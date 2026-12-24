import { getActionUserId } from '../utils/actionUserId';
import { httpAction } from '../_generated/server';
import { internal } from '../_generated/api';
import { PersistentTextStreaming, StreamId } from '@convex-dev/persistent-text-streaming';
import { components } from '../_generated/api';
import { readChatDeltas } from '../utils';
import { decryptApiKey } from './apiKeyCrypto';
import { chatReplies } from './replies';

const persistentTextStreaming = new PersistentTextStreaming(components.persistentTextStreaming);

// The page is on another origin and can read a refusal only with this header.
const refuse = (status: number, reason: string) =>
  new Response(reason, { status, headers: { 'Access-Control-Allow-Origin': '*' } });

// Main HTTP action for streaming chat responses
export const chatStream = httpAction(async (ctx, request) => {
  // Handle CORS preflight request
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const body = (await request.json().catch(() => null)) as { streamId?: unknown } | null;
  if (typeof body?.streamId !== 'string') {
    return refuse(400, 'Missing streamId');
  }

  // Answering spends the conversation owner's OpenAI key, so knowing a stream id
  // is not enough to start one.
  // Convex throws, rather than finding nobody, when a token is expired or malformed.
  const userId = await getActionUserId(ctx).catch(() => null);
  if (!userId) return refuse(401, 'Unauthorized');

  const { streamId } = body;
  if (!(await ctx.runQuery(internal.chats.query.ownsStream, { streamId, userId }))) {
    return refuse(404, 'Stream not found');
  }
  const replies = chatReplies(await ctx.runQuery(internal.chats.query.getLocale, { userId }));

  // The component answers a second start with a 205 that Convex cannot build.
  // On any refusal the page falls back to the saved text.
  const saved = await persistentTextStreaming.getStreamBody(ctx, streamId as StreamId);
  if (saved.status !== 'pending') {
    if (saved.status !== 'streaming') {
      // Nothing will write to this stream again, for example because it timed
      // out, so do not leave its message waiting for an answer.
      await ctx.runMutation(internal.chats.mutation.finishStream, {
        streamId,
        finalContent: saved.text || replies.interrupted,
      });
    }
    return refuse(409, 'Stream already started');
  }

  const generateChat = async (
    ctx: any,
    request: any,
    streamId: string,
    chunkAppender: (chunk: string) => Promise<void>,
  ) => {
    let streamCompleted = false;

    const safeChunkAppender = async (chunk: string) => {
      if (streamCompleted) {
        console.log('Stream already completed, skipping chunk:', chunk.slice(0, 50));
        return;
      }
      try {
        await chunkAppender(chunk);
      } catch (error) {
        console.error('Error appending chunk:', error);
        streamCompleted = true;
        throw error;
      }
    };

    const markStreamCompleted = async (messageId: string, content: string) => {
      if (streamCompleted) {
        console.log('Stream already marked as completed, skipping');
        return;
      }

      streamCompleted = true;
      try {
        await ctx.runMutation(internal.chats.mutation.markStreamComplete, {
          messageId,
          finalContent: content,
        });
        console.log('Stream marked as complete with content length:', content.length);
      } catch (error) {
        console.error('Error marking stream complete:', error);
      }
    };

    try {
      console.log('Generate chat called with streamId:', streamId);

      // Get the message that we're streaming to
      const message = await ctx.runQuery(internal.chats.query.getMessageByStreamId, { streamId });
      if (!message) {
        console.error('No message found for streamId:', streamId);
        await safeChunkAppender('Error: Message not found');
        await markStreamCompleted('', 'Error: Message not found');
        return;
      }

      // Check if already processed
      if (!message.isStreaming) {
        console.log('Message already completed, skipping');
        streamCompleted = true;
        return;
      }

      // Get conversation to get userId
      const conversation = await ctx.runQuery(internal.chats.query.getConversationById, {
        conversationId: message.conversationId,
      });

      if (!conversation) {
        await safeChunkAppender('Error: Conversation not found');
        await markStreamCompleted(message._id, 'Error: Conversation not found');
        return;
      }

      // Get conversation history
      const allMessages = await ctx.runQuery(internal.chats.query.getMessagesInternal, {
        conversationId: message.conversationId,
      });

      // Get the user's latest message
      const userMessages = allMessages.filter((m: any) => m.role === 'user');
      const latestUserMessage = userMessages[userMessages.length - 1];

      if (!latestUserMessage) {
        const defaultResponse = replies.greeting;
        for (let i = 0; i < defaultResponse.length; i++) {
          await safeChunkAppender(defaultResponse[i]);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await markStreamCompleted(message._id, defaultResponse);
        return;
      }

      // Get the user's API key
      const apiKeyDoc = await ctx.runQuery(internal.chats.query.getApiKeyByUserId, {
        userId: conversation.userId,
      });
      if (!apiKeyDoc) {
        const errorMsg = replies.missingKey;
        await safeChunkAppender(errorMsg);
        await markStreamCompleted(message._id, errorMsg);
        return;
      }

      const openaiApiKey = await decryptApiKey(apiKeyDoc.encryptedKey, conversation.userId);
      if (!openaiApiKey?.startsWith('sk-')) {
        const errorMsg = replies.unreadableKey;
        await safeChunkAppender(errorMsg);
        await markStreamCompleted(message._id, errorMsg);
        return;
      }

      // Build OpenAI messages format. The history already ends with the message
      // being answered, so appending it again would send it twice.
      const openaiMessages = allMessages
        .filter((msg: any) => !msg.isStreaming)
        .map((msg: any) => ({
          role: msg.role,
          content: msg.content,
        }));

      // Call OpenAI API directly
      try {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openaiApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o',
            messages: openaiMessages,
            stream: true,
            max_tokens: 2000,
            temperature: 0.7,
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`OpenAI API error: ${response.status} - ${errorText}`);
        }

        const reader = response.body?.getReader();
        if (!reader) {
          throw new Error('No response body');
        }

        const decoder = new TextDecoder();
        let fullContent = '';
        let hasContent = false;
        let pending = '';
        let streamFinished = false;

        while (!streamFinished) {
          const { done, value } = await reader.read();
          // The last line may end without a line break.
          const text = done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
          const parsed = readChatDeltas(pending + text);
          pending = parsed.rest;
          streamFinished = done || parsed.finished;

          for (const content of parsed.deltas) {
            fullContent += content;
            hasContent = true;
            await safeChunkAppender(content);
          }
        }

        console.log('Stream completed. Total content length:', fullContent.length);

        if (hasContent && fullContent) {
          await markStreamCompleted(message._id, fullContent);
        } else if (!hasContent) {
          const fallbackMsg = replies.empty;
          await safeChunkAppender(fallbackMsg);
          await markStreamCompleted(message._id, fallbackMsg);
        }
      } catch (openaiError) {
        console.error('OpenAI streaming error:', openaiError);
        const errorMessage = replies.openaiError;
        await safeChunkAppender(errorMessage);
        await markStreamCompleted(message._id, errorMessage);
      }
    } catch (error) {
      console.error('Chat generation error:', error);
      const errorMessage = replies.failed;

      try {
        await safeChunkAppender(errorMessage);
      } catch (chunkError) {
        console.error('Failed to append error chunk:', chunkError);
      }

      try {
        const message = await ctx.runQuery(internal.chats.query.getMessageByStreamId, { streamId });
        if (message && message.isStreaming) {
          await markStreamCompleted(message._id, errorMessage);
        }
      } catch (e) {
        console.error('Failed to mark message as complete on error:', e);
      }
    }
  };

  const response = await persistentTextStreaming.stream(
    ctx,
    request,
    streamId as StreamId,
    generateChat,
  );

  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Vary', 'Origin');
  return response;
});
