import { describe, expect, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import { addMember, createBackend, postFields } from './setup';

const PRIVATE_FIELDS = ['email', 'name', 'locale', 'githubId', 'displayNameLower'];

describe('public profiles', () => {
  test('never expose private fields to other people', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, 'Ada');
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', { ...postFields, authorId: userId }),
    );
    await as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });

    const profile = await t.query(api.users.query.getProfile, { userId });
    const batch = await t.query(api.users.query.getProfilesByUserIds, { userIds: [userId] });
    const [commenter] = await t.query(api.comments.query.getCommentAuthorProfiles, { postId });

    for (const view of [profile, batch[userId], commenter]) {
      expect(view?.displayName).toBe('Ada');
      for (const field of PRIVATE_FIELDS) expect(view).not.toHaveProperty(field);
    }
  });

  test('the owner still reads their own email', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    const me = await as.query(api.users.query.currentUser, {});
    expect(me?.profile?.email).toBe('ada@example.com');
  });
});

describe('createOrUpdateUser', () => {
  test('takes the email from the account, not from the caller', async () => {
    const t = createBackend();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'real@example.com' }));
    await t
      .withIdentity({ subject: `${userId}|session` })
      .mutation(api.users.mutation.createOrUpdateUser, {
        email: 'someone-else@example.com',
        displayName: 'grace',
      });
    const saved = await t.run((ctx) => ctx.db.query('userProfiles').first());
    expect(saved?.email).toBe('real@example.com');
  });

  test('keeps the profile reachable by URL after a rename', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, 'Ada');
    await as.mutation(api.users.mutation.createOrUpdateUser, { displayName: 'lovelace' });
    const found = await t.query(api.users.query.getProfileByDisplayName, {
      displayName: 'lovelace',
    });
    expect(found?.userId).toBe(userId);
  });

  test('rejects a name another member uses in a different case', async () => {
    const t = createBackend();
    await addMember(t, 'Ada');
    const { as } = await addMember(t, 'Grace');
    await expect(
      as.mutation(api.users.mutation.createOrUpdateUser, { displayName: 'ada' }),
    ).rejects.toThrow('errors.profile.displayNameTaken');
  });

  test('does not take a reserved word from the sign-in name', async () => {
    const t = createBackend();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
    const as = t.withIdentity({ subject: `${userId}|session` });
    await as.mutation(api.users.mutation.createOrUpdateUser, { name: 'admin' });
    const me = await as.query(api.users.query.currentUser, {});
    expect(me?.profile?.displayName).toMatch(/^User-/);
  });

  test('lets a member keep a name that differs from another only by case', async () => {
    const t = createBackend();
    await addMember(t, 'Ada');
    const { userId, as } = await addMember(t, 'Grace');
    // Stored before names were compared without case.
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first();
      await ctx.db.patch(profile!._id, { displayName: 'ada', displayNameLower: 'ada' });
    });
    await as.mutation(api.users.mutation.createOrUpdateUser, {
      displayName: 'ada',
      organization: 'CPK',
    });
    const me = await as.query(api.users.query.currentUser, {});
    expect(me?.profile?.organization).toBe('CPK');
  });

  test('requires sign-in', async () => {
    const t = createBackend();
    await expect(
      t.mutation(api.users.mutation.createOrUpdateUser, { displayName: 'ada' }),
    ).rejects.toThrow('errors.auth.required');
  });
});

test('ensureUserProfile gives a second person with the same name their own address', async () => {
  const t = createBackend();
  await addMember(t, 'Ada');
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ada' }));
  await t
    .withIdentity({ subject: `${userId}|session` })
    .mutation(api.users.mutation.ensureUserProfile, {});
  const found = await t.query(api.users.query.getProfileByDisplayName, { displayName: 'ada-2' });
  expect(found?.userId).toBe(userId);
});

describe('updateProfile', () => {
  test('stores only web links', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, 'Ada');
    await as.mutation(api.users.mutation.updateProfile, {
      displayName: 'ada',
      socialLinks: ['github.com/ada', 'javascript:alert(1)', 'https://ada.dev', ' '],
    });
    const profile = await t.query(api.users.query.getProfile, { userId });
    expect(profile?.socialLinks).toEqual(['https://github.com/ada', 'https://ada.dev']);
  });

  // A post may show the same image, so replacing an avatar deletes nothing.
  test('keeps the upload of an avatar it replaces', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['old'])));
    const { url } = await as.mutation(api.files.mutation.saveFileMetadata, {
      storageId,
      fileName: 'old.png',
      contentType: 'image/png',
    });
    await as.mutation(api.users.mutation.updateProfile, { displayName: 'ada', avatarUrl: url });
    await as.mutation(api.users.mutation.updateProfile, { displayName: 'ada' });

    expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).not.toBeNull();
  });
});

describe('uploads', () => {
  async function uploadBy(t: ReturnType<typeof createBackend>) {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['x'])));
    return { storageId, fileName: 'x.png', contentType: 'image/png' };
  }

  test('one account cannot claim or delete another account’s file', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const eve = await addMember(t, 'Eve');
    const file = await uploadBy(t);
    await ada.as.mutation(api.files.mutation.saveFileMetadata, file);

    await expect(eve.as.mutation(api.files.mutation.saveFileMetadata, file)).rejects.toThrow(
      'Not authorized',
    );
    await expect(
      eve.as.action(api.files.action.deleteFileByStorageId, { storageId: file.storageId }),
    ).rejects.toThrow('Not authorized');
    expect(await t.run((ctx) => ctx.storage.getUrl(file.storageId))).not.toBeNull();
  });

  test('a file without a record cannot be deleted by id alone', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Eve');
    const { storageId } = await uploadBy(t);
    await expect(as.action(api.files.action.deleteFileByStorageId, { storageId })).rejects.toThrow(
      'Not authorized',
    );
  });

  test('the owner can delete their file', async () => {
    const t = createBackend();
    const { as } = await addMember(t, 'Ada');
    const file = await uploadBy(t);
    await as.mutation(api.files.mutation.saveFileMetadata, file);
    await as.action(api.files.action.deleteFileByStorageId, { storageId: file.storageId });
    expect(await t.run((ctx) => ctx.db.query('files').collect())).toEqual([]);
  });
});

describe('a sign-in name in another script', () => {
  test('gives a new member a name the profile form accepts', async () => {
    const t = createBackend();
    const userId = await t.run((ctx) => ctx.db.insert('users', { name: '홍길동' }));
    const as = t.withIdentity({ subject: `${userId}|session` });
    await as.mutation(api.users.mutation.ensureUserProfile, {});
    const displayName = (await as.query(api.users.query.currentUser, {}))?.profile?.displayName;
    expect(displayName).toMatch(/^User-/);
    await as.mutation(api.users.mutation.updateProfile, { displayName: displayName!, tags: ['a'] });
  });

  test('does not lock out a member who already has it', async () => {
    const t = createBackend();
    const { userId, as } = await addMember(t, '홍길동');
    const edit = { displayName: '홍길동', description: 'Hello' };
    await as.mutation(api.users.mutation.updateProfile, edit);
    await as.mutation(api.users.mutation.createOrUpdateUser, edit);
    const profile = await t.query(api.users.query.getProfile, { userId });
    expect(profile).toMatchObject(edit);
    await expect(
      as.mutation(api.users.mutation.updateProfile, { displayName: '김철수' }),
    ).rejects.toThrow('errors.username.required');
  });
});

test('an oversized profile or showcase is refused', async () => {
  const t = createBackend();
  const { as } = await addMember(t, 'Ada');
  const description = 'x'.repeat(60_000);
  await expect(
    as.mutation(api.users.mutation.updateProfile, { displayName: 'ada', description }),
  ).rejects.toThrow('errors.inputTooLong');
  const showcase = {
    title: 'App',
    description: '',
    category: 'FLUTTER',
    websiteUrl: 'example.com',
    imageUrl: 'example.com/a.png',
  };
  await as.mutation(api.showcases.mutation.createShowcase, showcase);
  await expect(
    as.mutation(api.showcases.mutation.createShowcase, { ...showcase, description }),
  ).rejects.toThrow('errors.inputTooLong');
});
