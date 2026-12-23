import { describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import { readChatDeltas } from '../../convex/utils';
import { addMember, createBackend, postFields } from './setup';

const firstPage = { paginationOpts: { numItems: 10, cursor: null } };
const subscription = { p256dh: 'key', auth: 'secret' };

describe('like notifications', () => {
  test('liking twice refreshes one notification', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
    );
    for (let i = 0; i < 3; i++) {
      await eve.as.mutation(api.posts.mutation.toggleLike, { postId });
    }
    const { page } = await ada.as.query(api.notifications.query.getUserNotifications, firstPage);
    expect(page).toHaveLength(1);
  });

  test('two comments by the same author notify separately', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
    );
    for (const content of ['one', 'two']) {
      const commentId = await ada.as.mutation(api.comments.mutation.addComment, {
        postId,
        content,
      });
      await eve.as.mutation(api.comments.mutation.toggleLike, { commentId });
    }
    expect(await ada.as.query(api.notifications.query.getUnreadCount, {})).toBe(2);
  });
});

test('a notification survives the account that triggered it', async () => {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const postId = await t.run((ctx) =>
    ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
  );
  await eve.as.mutation(api.posts.mutation.toggleLike, { postId });
  await t.run(async (ctx) => {
    const profile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', eve.userId))
      .first();
    if (profile) await ctx.db.delete(profile._id);
    await ctx.db.delete(eve.userId);
  });
  const { page } = await ada.as.query(api.notifications.query.getUserNotifications, firstPage);
  expect(page[0].triggeredBy.displayName).toBe('Unknown User');
  expect(await ada.as.query(api.notifications.query.getRecentNotifications, {})).toHaveLength(1);
});

test('deleting a post removes its notifications and leaves the others', async () => {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const [gone, kept] = await t.run(async (ctx) => [
    await ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
    await ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
  ]);
  for (const postId of [gone, kept]) {
    await eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });
    await eve.as.mutation(api.posts.mutation.toggleLike, { postId });
  }
  await ada.as.mutation(api.posts.mutation.deletePost, { postId: gone });
  const { page } = await ada.as.query(api.notifications.query.getUserNotifications, firstPage);
  expect(page.map((item) => item.postId)).toEqual([kept, kept]);
});

test('a mention in a draft notifies only those who can read the draft', async () => {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const [draft, open] = await t.run(async (ctx) => [
    await ctx.db.insert('posts', { ...postFields, authorId: ada.userId, status: 'draft' }),
    await ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
  ]);
  for (const postId of [draft, open]) {
    await ada.as.mutation(api.comments.mutation.addComment, { postId, content: '@Eve hi' });
  }
  const { page } = await eve.as.query(api.notifications.query.getUserNotifications, firstPage);
  expect(page.map((item) => item.postId)).toEqual([open]);
});

describe('push subscriptions', () => {
  const endpoint = 'https://push.example.com/abc';

  test('follow the account signed in on the browser', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    await ada.as.mutation(api.notifications.mutation.subscribeToPush, {
      endpoint,
      ...subscription,
    });
    await eve.as.mutation(api.notifications.mutation.subscribeToPush, {
      endpoint,
      ...subscription,
    });

    const active = (userId: typeof ada.userId) =>
      t.query(internal.notifications.query.getActivePushSubscriptions, { userId });
    expect(await active(ada.userId)).toEqual([]);
    expect(await active(eve.userId)).toHaveLength(1);

    await t.mutation(internal.notifications.mutation.deactivateSubscription, { endpoint });
    expect(await active(eve.userId)).toEqual([]);
  });

  test('accept only https endpoints', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    await expect(
      as.mutation(api.notifications.mutation.subscribeToPush, {
        endpoint: 'http://169.254.169.254/latest',
        ...subscription,
      }),
    ).rejects.toThrow();
  });
});

test('a chat stream is readable by its owner only', async () => {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  await t.run(async (ctx) => {
    const now = new Date().toISOString();
    const conversationId = await ctx.db.insert('conversations', {
      title: 'x',
      userId: ada.userId,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('messages', {
      conversationId,
      role: 'assistant',
      content: '',
      streamId: 'stream-1',
      createdAt: now,
    });
  });
  const denied = { text: '', status: 'error' };
  expect(await t.query(api.chats.query.getChatBody, { streamId: 'stream-1' })).toEqual(denied);
  expect(await eve.as.query(api.chats.query.getChatBody, { streamId: 'stream-1' })).toEqual(denied);
});

describe('readChatDeltas', () => {
  const line = (content: string) =>
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`;

  test('loses nothing when a chunk ends mid-line', () => {
    const stream = `${line('안녕')}\n${line('하세요')}\ndata: [DONE]\n`;
    for (let cut = 0; cut <= stream.length; cut++) {
      const first = readChatDeltas(stream.slice(0, cut));
      const second = first.finished
        ? { deltas: [], finished: true }
        : readChatDeltas(first.rest + stream.slice(cut));
      expect([...first.deltas, ...second.deltas].join('')).toBe('안녕하세요');
      expect(second.finished).toBe(true);
    }
  });
});

test('a member keeps a bounded number of push subscriptions, the newest ones', async () => {
  const t = createBackend();
  const { userId, as } = await addMember(t, 'Ada');
  for (let i = 0; i < 25; i++) {
    await as.mutation(api.notifications.mutation.subscribeToPush, {
      endpoint: `https://push.example.com/${i}`,
      ...subscription,
    });
  }
  const rows = await t.run((ctx) =>
    ctx.db
      .query('pushSubscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .collect(),
  );
  expect(rows).toHaveLength(20);
  expect(rows.some((row) => row.endpoint.endsWith('/24'))).toBe(true);
});
