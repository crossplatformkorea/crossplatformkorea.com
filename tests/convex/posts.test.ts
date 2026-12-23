import { describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { extractMentions, resolveMentions } from '../../convex/utils/mentions';
import { addMember, createBackend, postFields } from './setup';

const draftInput = { category: 'NEWS', title: 'Hello', content: 'World', tags: [] };

describe('comments on a draft', () => {
  test('are hidden from everyone but the author', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: ada.userId, status: 'draft' }),
    );
    await ada.as.mutation(api.comments.mutation.addComment, { postId, content: 'note to self' });

    expect(await ada.as.query(api.comments.query.getCommentsByPostId, { postId })).toHaveLength(1);
    expect(await eve.as.query(api.comments.query.getCommentsByPostId, { postId })).toEqual([]);
    expect(await t.query(api.comments.query.getCommentCount, { postId })).toBe(0);
    await expect(
      eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' }),
    ).rejects.toThrow('Post not found');
  });
});

describe('addComment', () => {
  test('rejects empty and oversized comments', async () => {
    const t = createBackend();
    const { as, userId } = await addMember(t, 'Ada');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: userId }),
    );
    const add = (content: string) =>
      as.mutation(api.comments.mutation.addComment, { postId, content });
    await expect(add('   ')).rejects.toThrow('errors.comment.empty');
    await expect(add('a'.repeat(5001))).rejects.toThrow('errors.comment.tooLong');
  });

  test('notifies each mentioned member once', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
    );
    await ada.as.mutation(api.comments.mutation.addComment, {
      postId,
      content: '@Eve look',
      mentionedUsers: [eve.userId, eve.userId],
    });
    expect(await eve.as.query(api.notifications.query.getUnreadCount, {})).toBe(1);
  });
});

describe('createPost', () => {
  test.each([
    [{ title: '  ' }, 'errors.titleRequired'],
    [{ title: 'a'.repeat(201) }, 'errors.titleTooLong'],
    [{ content: ' ' }, 'errors.contentRequired'],
    [{ category: 'NOPE' }, 'errors.categoryInvalid'],
  ])('rejects %p', async (override, message) => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    await expect(
      as.mutation(api.posts.mutation.createPost, { ...draftInput, status: 'draft', ...override }),
    ).rejects.toThrow(message);
  });

  test('keeps the upload the post shows and deletes the one it does not', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    const upload = async () => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob([crypto.randomUUID()])));
      return await as.mutation(api.files.mutation.saveFileMetadata, {
        storageId,
        fileName: 'x.png',
        contentType: 'image/png',
      });
    };
    const kept = await upload();
    const dropped = await upload();
    const postId = await as.mutation(api.posts.mutation.createPost, {
      ...draftInput,
      status: 'draft',
      content: `![x](${kept.url} "A title")`,
      storageIds: [kept.storageId, dropped.storageId],
    });
    const files = await t.run((ctx) => ctx.db.query('files').collect());
    expect(files.map(({ _id, postId }) => ({ _id, postId }))).toEqual([
      { _id: kept.fileId, postId },
    ]);

    await as.mutation(api.posts.mutation.deletePost, { postId });
    expect(await t.run((ctx) => ctx.db.query('files').collect())).toEqual([]);
  });
});

describe('updatePost', () => {
  test('an emptied YouTube field removes the video and its thumbnail', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    const postId = await as.mutation(api.posts.mutation.createPost, {
      ...draftInput,
      status: 'draft',
      youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
    });
    await as.mutation(api.posts.mutation.updatePost, { postId, content: 'Edited' });
    const edited = await as.query(api.posts.query.getById, { id: postId });
    expect(edited?.thumbnail).toContain('dQw4w9WgXcQ');

    await as.mutation(api.posts.mutation.updatePost, { postId, content: 'Again', youtubeUrl: '' });
    const cleared = await as.query(api.posts.query.getById, { id: postId });
    expect(cleared?.youtubeUrl).toBeUndefined();
    expect(cleared?.thumbnail).toBe('');
  });

  test('keeps a stored title that is longer than the limit', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, 'Ada');
    const title = 'x'.repeat(5000);
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, title, authorId: userId }),
    );
    await as.mutation(api.posts.mutation.updatePost, { postId, title, content: 'Edited' });
    expect((await as.query(api.posts.query.getById, { id: postId }))?.title).toBe(title);
    await expect(
      as.mutation(api.posts.mutation.updatePost, { postId, title: `${title}y` }),
    ).rejects.toThrow();
  });

  test('is limited to the author', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
    );
    await expect(
      eve.as.mutation(api.posts.mutation.updatePost, { postId, title: 'Mine' }),
    ).rejects.toThrow('Permission denied');
    await expect(eve.as.mutation(api.posts.mutation.deletePost, { postId })).rejects.toThrow(
      'Permission denied',
    );
  });
});

test('public lists clamp the page size a caller asks for', async () => {
  const t = createBackend();
  const { userId } = await addMember(t, 'Ada');
  await t.run(async (ctx) => {
    for (let i = 0; i < 105; i++) {
      await ctx.db.insert('posts', { ...postFields, authorId: userId, publishedAt: i });
    }
  });
  const byAuthor = await t.query(api.posts.query.getPostsByAuthor, {
    authorId: userId,
    limit: 100000,
  });
  expect(byAuthor).toHaveLength(100);
});

describe('mentions', () => {
  test('read names in any script but not emails or package scopes', () => {
    expect(extractMentions('@hyo-dev, @홍길동 and a@b.com, @types/node, @hyo-dev')).toEqual([
      'hyo-dev',
      '홍길동',
    ]);
  });

  test('resolve through a trailing Korean particle, whatever the case', async () => {
    const t = createBackend();
    const { userId } = await addMember(t, 'Hyo');
    const ids = await t.run((ctx) => resolveMentions(ctx, extractMentions('@hyo님 안녕하세요')));
    expect(ids).toEqual([userId]);
  });
});

describe('a feature request link', () => {
  test('that is mistyped reads as not found instead of failing', async () => {
    const t = createBackend();
    expect(await t.query(api.featureRequests.query.getById, { id: 'nope' })).toBeNull();
    expect(
      await t.query(api.featureRequests.query.getComments, { featureRequestId: 'nope' }),
    ).toEqual([]);
  });
});

test('the cron publishes a due post behind many scheduled later ones', async () => {
  const t = createBackend();
  const inAYear = new Date(Date.now() + 365 * 86_400_000).toISOString();
  const due = await t.run(async (ctx) => {
    for (let i = 0; i < 120; i++) {
      await ctx.db.insert('posts', { ...postFields, status: 'scheduled', publishAt: inAYear });
    }
    return {
      utc: await ctx.db.insert('posts', {
        ...postFields,
        status: 'scheduled',
        publishAt: new Date(Date.now() - 60_000).toISOString(),
      }),
      // The same moment as a script may store it: Seoul time with its offset.
      seoul: await ctx.db.insert('posts', {
        ...postFields,
        status: 'scheduled',
        publishAt: `${new Date(Date.now() + 9 * 3_600_000 - 60_000).toISOString().slice(0, 19)}+09:00`,
      }),
      soon: await ctx.db.insert('posts', {
        ...postFields,
        status: 'scheduled',
        publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    };
  });
  const { published } = await t.mutation(internal.posts.admin.publishDuePosts, {});
  expect(published).toBe(2);
  const status = (id: Id<'posts'>) => t.run(async (ctx) => (await ctx.db.get(id))?.status);
  expect(await status(due.utc)).toBe('published');
  expect(await status(due.seoul)).toBe('published');
  expect(await status(due.soon)).toBe('scheduled');
});

test('a visitor sees published posts behind an author’s drafts', async () => {
  const t = createBackend();
  const { userId, as } = await addMember(t, 'Ada');
  const publicId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('posts', { ...postFields, authorId: userId });
    for (let i = 0; i < 12; i++) {
      await ctx.db.insert('posts', { ...postFields, authorId: userId, status: 'draft' });
    }
    return id;
  });
  const args = { authorId: userId, limit: 5 };
  const seen = await t.query(api.posts.query.getPostsByAuthor, args);
  expect(seen.map((post) => post._id)).toEqual([publicId]);
  expect(await as.query(api.posts.query.getPostsByAuthor, args)).toHaveLength(5);
});

test('oversized tags are refused, but stored ones do not block an edit', async () => {
  const t = createBackend();
  const { userId, as } = await addMember(t, 'Ada');
  const tags = ['x'.repeat(5000)];
  await expect(
    as.mutation(api.posts.mutation.createPost, { ...draftInput, status: 'draft', tags }),
  ).rejects.toThrow('errors.inputTooLong');
  const postId = await t.run((ctx) =>
    ctx.db.insert('posts', { ...postFields, tags, authorId: userId }),
  );
  await as.mutation(api.posts.mutation.updatePost, { postId, title: 'Renamed', tags });
  expect((await as.query(api.posts.query.getById, { id: postId }))?.title).toBe('Renamed');
});

test('feature requests are ordered by votes across pages', async () => {
  const t = createBackend();
  await t.run(async (ctx) => {
    for (const votes of [1, 5, 3, 9]) {
      const row = { title: 'x', description: '', status: 'requested', userId: 'u', voterIds: [] };
      await ctx.db.insert('featureRequests', { ...row, votes });
      await ctx.db.insert('featureRequests', { ...row, votes: votes + 100, deletedAt: 1 });
    }
  });
  const list = (cursor: string | null) =>
    t.query(api.featureRequests.query.getAll, { paginationOpts: { numItems: 2, cursor } });
  const first = await list(null);
  const second = await list(first.continueCursor);
  expect([...first.page, ...second.page].map(({ votes }) => votes)).toEqual([9, 5, 3, 1]);
});

test('a missing Slack webhook fails in production only', async () => {
  const t = createBackend();
  const postId = await t.run((ctx) => ctx.db.insert('posts', postFields));
  const send = () =>
    t.action(internal.posts.action.sendSlackNotification, {
      postId,
      title: 'Hello',
      content: 'World',
      category: 'NEWS',
    });
  const environment = process.env.ENVIRONMENT;
  try {
    delete process.env.ENVIRONMENT;
    expect((await send()).success).toBe(false);
    process.env.ENVIRONMENT = 'production';
    await expect(send()).rejects.toThrow('SLACK_WEBHOOK_URL is not configured');
  } finally {
    if (environment === undefined) delete process.env.ENVIRONMENT;
    else process.env.ENVIRONMENT = environment;
  }
});
