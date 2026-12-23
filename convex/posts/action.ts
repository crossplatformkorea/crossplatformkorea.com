'use node';

import { internalAction } from '../_generated/server';
import { v } from 'convex/values';
import { escapeSlackText } from '../utils/slack';

// Webhook URLs from environment variables (only set in production deployment)
const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

/**
 * A missing webhook is normal locally, but in production it means announcements
 * are silently not going out — the one case worth failing loudly for.
 */
function missingWebhook(name: string): { success: false; error: string } {
  if (process.env.ENVIRONMENT === 'production') {
    throw new Error(`${name} is not configured on a production deployment`);
  }
  console.log(`${name} is not configured, skipping notification`);
  return { success: false, error: `${name} not configured` };
}

// Send notification to Slack when a new post is created
export const sendSlackNotification = internalAction({
  args: {
    postId: v.id('posts'),
    title: v.string(),
    content: v.string(),
    category: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    error: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    if (!SLACK_WEBHOOK_URL) {
      return missingWebhook('SLACK_WEBHOOK_URL');
    }

    try {
      // Strip HTML tags and truncate content
      const plainContent = args.content.replace(/<[^>]*>/g, '').trim();
      const truncatedContent =
        plainContent.length > 200 ? plainContent.substring(0, 200) + '...' : plainContent;

      // Build the Slack message
      const slackMessage = {
        blocks: [
          {
            type: 'header',
            text: {
              type: 'plain_text',
              text: '📝 새 게시물이 등록되었습니다!',
              emoji: true,
            },
          },
          {
            type: 'section',
            fields: [
              {
                type: 'mrkdwn',
                text: `*제목:*\n${escapeSlackText(args.title)}`,
              },
              {
                type: 'mrkdwn',
                text: `*카테고리:*\n${escapeSlackText(args.category)}`,
              },
            ],
          },
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*내용:*\n${escapeSlackText(truncatedContent)}`,
            },
          },
          {
            type: 'actions',
            elements: [
              {
                type: 'button',
                text: {
                  type: 'plain_text',
                  text: '게시물 보기',
                  emoji: true,
                },
                url: `https://crossplatformkorea.com/post/${args.postId}`,
                style: 'primary',
              },
            ],
          },
        ],
      };

      const response = await fetch(SLACK_WEBHOOK_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(slackMessage),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Slack webhook rejected the message (HTTP ${response.status}): ${errorText.slice(0, 300)}`,
        );
      }

      console.log('Slack notification sent successfully for post:', args.postId);
      return { success: true };
    } catch (error) {
      // Rethrow. Every caller ignores the return value, and a scheduled action
      // that resolves is recorded as "success" in _scheduled_functions — so a
      // returned failure vanishes as soon as logs rotate, which is exactly how
      // a silently undelivered announcement goes unnoticed for days. Throwing
      // records the error against the scheduled job permanently.
      console.error('Failed to send Slack notification:', error);
      throw error;
    }
  },
});

// Send notification to Discord when a new post is created
export const sendDiscordNotification = internalAction({
  args: {
    postId: v.id('posts'),
    title: v.string(),
    content: v.string(),
    category: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    error: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    if (!DISCORD_WEBHOOK_URL) {
      return missingWebhook('DISCORD_WEBHOOK_URL');
    }

    try {
      // Strip HTML tags and truncate content
      const plainContent = args.content.replace(/<[^>]*>/g, '').trim();
      const truncatedContent =
        plainContent.length > 200 ? plainContent.substring(0, 200) + '...' : plainContent;

      // Build the Discord message
      const discordMessage = {
        content: '**📝 새로운 게시물이 등록되었습니다!**',
        tts: false,
        embeds: [
          {
            title: args.title,
            description: truncatedContent,
            color: 5814783, // Blue color
            fields: [
              {
                name: '카테고리',
                value: args.category,
                inline: true,
              },
            ],
            url: `https://crossplatformkorea.com/post/${args.postId}`,
          },
        ],
        components: [],
        flags: 0,
      };

      const response = await fetch(DISCORD_WEBHOOK_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(discordMessage),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Discord webhook rejected the message (HTTP ${response.status}): ${errorText.slice(0, 300)}`,
        );
      }

      console.log('Discord notification sent successfully for post:', args.postId);
      return { success: true };
    } catch (error) {
      // See the note in sendSlackNotification: a returned failure is invisible.
      console.error('Failed to send Discord notification:', error);
      throw error;
    }
  },
});
