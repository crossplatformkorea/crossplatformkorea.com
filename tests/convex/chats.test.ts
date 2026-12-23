import { Glob } from 'bun';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import path from 'node:path';
import { chatReplies } from '../../convex/chats/replies';
import { api, components, internal } from '../../convex/_generated/api';
import { decryptApiKey, encryptApiKey } from '../../convex/chats/apiKeyCrypto';
import { addMember, createBackend, type Backend } from './setup';

const API_KEY = 'sk-proj-example_123';
const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.CHAT_KEY_SECRET = btoa('0123456789abcdef0123456789abcdef');
});
afterEach(() => {
  delete process.env.CHAT_KEY_SECRET;
  globalThis.fetch = realFetch;
});

const storedKeys = (t: Backend) => t.run((ctx) => ctx.db.query('apiKeys').collect());

describe('stored OpenAI keys', () => {
  test('are encrypted, differently each time', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, 'Ada');
    await as.mutation(api.chats.mutation.storeApiKey, { apiKey: ` ${API_KEY} ` });
    const [first] = await storedKeys(t);
    expect(first.encryptedKey).toStartWith('v1.');
    expect(atob(first.encryptedKey.split('.')[2])).not.toContain('sk-');
    expect(await decryptApiKey(first.encryptedKey, userId)).toBe(API_KEY);

    await as.mutation(api.chats.mutation.storeApiKey, { apiKey: API_KEY });
    const rows = await storedKeys(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].encryptedKey).not.toBe(first.encryptedKey);
  });

  test('never go back to the browser and can be deleted', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    await as.mutation(api.chats.mutation.storeApiKey, { apiKey: API_KEY });
    expect(await as.query(api.chats.query.getApiKey, {})).toBeNull();
    expect(await as.query(api.chats.query.hasApiKey, {})).toBe(true);
    await as.mutation(api.chats.mutation.deleteApiKey, {});
    expect(await as.query(api.chats.query.hasApiKey, {})).toBe(false);
  });

  test('are not saved when the deployment has no usable secret', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    for (const secret of [undefined, btoa('too short')]) {
      if (secret) process.env.CHAT_KEY_SECRET = secret;
      else delete process.env.CHAT_KEY_SECRET;
      await expect(
        as.mutation(api.chats.mutation.storeApiKey, { apiKey: API_KEY }),
      ).rejects.toThrow('CHAT_KEY_SECRET');
    }
    expect(await storedKeys(t)).toEqual([]);
  });

  test('must look like a key', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    for (const apiKey of ['', 'pk-123', 'sk-', 'sk-one two', 'sk-한글']) {
      await expect(as.mutation(api.chats.mutation.storeApiKey, { apiKey })).rejects.toThrow();
    }
  });

  test('open only for their owner, their secret and unchanged', async () => {
    const sealed = await encryptApiKey(API_KEY, 'ada');
    expect(await decryptApiKey(sealed, 'eve')).toBeNull();
    const last = sealed.at(-5) === 'A' ? 'B' : 'A';
    expect(await decryptApiKey(sealed.slice(0, -5) + last + sealed.slice(-4), 'ada')).toBeNull();
    for (const broken of ['v1.', 'v1.%%.%%', '%%']) {
      expect(await decryptApiKey(broken, 'ada')).toBeNull();
    }
    process.env.CHAT_KEY_SECRET = btoa('fedcba9876543210fedcba9876543210');
    expect(await decryptApiKey(sealed, 'ada')).toBeNull();
  });

  test('from before encryption are encrypted once by the migration', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    await eve.as.mutation(api.chats.mutation.storeApiKey, { apiKey: API_KEY });
    await t.run((ctx) =>
      ctx.db.insert('apiKeys', { userId: ada.userId, encryptedKey: btoa(API_KEY), createdAt: '' }),
    );
    const migrate = () => t.mutation(internal.chats.migrations.encryptApiKeys, {});
    expect(await migrate()).toEqual({ encrypted: 1, alreadyEncrypted: 1, unreadable: 0 });
    expect(await migrate()).toEqual({ encrypted: 0, alreadyEncrypted: 2, unreadable: 0 });
    for (const row of await storedKeys(t)) {
      expect(row.encryptedKey).toStartWith('v1.');
      expect(await decryptApiKey(row.encryptedKey, row.userId)).toBe(API_KEY);
    }
  });
});

describe('the chat stream endpoint', () => {
  async function createChatBackend() {
    const t = createBackend();
    const root = path.resolve(
      import.meta.dir,
      '../../node_modules/@convex-dev/persistent-text-streaming/dist/component',
    );
    const { default: schema } = await import(path.join(root, 'schema.js'));
    const modules = Object.fromEntries(
      [...new Glob('**/*.js').scanSync(root)].map((file) => [
        `/component/${file}`,
        () => import(path.join(root, file)),
      ]),
    );
    t.registerComponent('persistentTextStreaming', schema, modules);
    return t;
  }

  async function ask(owner: Awaited<ReturnType<typeof addMember>>['as']) {
    await owner.mutation(api.chats.mutation.storeApiKey, { apiKey: API_KEY });
    const conversationId = await owner.mutation(api.chats.mutation.createConversation, {
      title: 'x',
    });
    const { streamId } = await owner.mutation(api.chats.mutation.sendMessage, {
      conversationId,
      content: 'hello',
    });
    return { conversationId, streamId };
  }

  const start = (client: Pick<Backend, 'fetch'>, streamId: string) =>
    client.fetch('/chat-stream', { method: 'POST', body: JSON.stringify({ streamId }) });

  test('answers its owner with the decrypted key and nobody else', async () => {
    const t = await createChatBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const { conversationId, streamId } = await ask(ada.as);

    const sent: (string | null)[] = [];
    globalThis.fetch = async (_url: unknown, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get('authorization'));
      const chunk = JSON.stringify({ choices: [{ delta: { content: 'Hi Ada' } }] });
      return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`);
    };

    expect((await start(t, streamId)).status).toBe(401);
    expect((await start(eve.as, streamId)).status).toBe(404);
    expect((await start(ada.as, 'no-such-stream')).status).toBe(404);
    expect(sent).toEqual([]);

    const response = await start(ada.as, streamId);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Hi Ada');
    expect(sent).toEqual([`Bearer ${API_KEY}`]);

    expect((await start(ada.as, streamId)).status).toBe(409);
    expect(sent).toHaveLength(1);

    const messages = await ada.as.query(api.chats.query.getMessages, { conversationId });
    expect(messages.at(-1)).toMatchObject({ content: 'Hi Ada', isStreaming: false });
  });

  test('ends a message whose stream timed out', async () => {
    const t = await createChatBackend();
    const { userId, as } = await addMember(t, 'Ada');
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .unique();
      await ctx.db.patch(profile!._id, { locale: 'ja' });
    });
    const { conversationId, streamId } = await ask(as);
    await t.mutation(components.persistentTextStreaming.lib.setStreamStatus, {
      streamId,
      status: 'timeout',
    });
    expect((await start(as, streamId)).status).toBe(409);
    const messages = await as.query(api.chats.query.getMessages, { conversationId });
    expect(messages.at(-1)?.isStreaming).toBe(false);
    expect(messages.at(-1)?.content).toBe(chatReplies('ja').interrupted);
  });

  test('asks for the key again when it cannot be read', async () => {
    const t = await createChatBackend();
    const { as } = await addMember(t, 'Ada');
    const { streamId } = await ask(as);
    process.env.CHAT_KEY_SECRET = btoa('fedcba9876543210fedcba9876543210');
    expect(await (await start(as, streamId)).text()).toContain('enter it again');
  });
});

test('a deleted conversation reads as empty, and another member’s stays closed', async () => {
  const t = createBackend();
  const { as } = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const conversationId = await as.mutation(api.chats.mutation.createConversation, { title: 'A' });
  await expect(eve.as.query(api.chats.query.getMessages, { conversationId })).rejects.toThrow(
    'access denied',
  );
  await as.mutation(api.chats.mutation.deleteConversation, { conversationId });
  expect(await as.query(api.chats.query.getMessages, { conversationId })).toEqual([]);
});
