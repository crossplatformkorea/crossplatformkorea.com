import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { api, components, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { addMember, createBackend, signIn, withToken, type Backend } from './setup';

const realFetch = globalThis.fetch;
let mails: { to: string; subject: string; code: string }[] = [];

beforeEach(() => {
  mails = [];
  process.env.AUTH_RESEND_KEY = 'test';
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    const { to, subject, text } = JSON.parse(init.body);
    mails.push({ to: [to].flat()[0], subject, code: text.match(/\d{8}/)[0] });
    return Response.json({ id: 'mail' });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  delete process.env.AUTH_RESEND_KEY;
  globalThis.fetch = realFetch;
  setSystemTime();
});

const users = (t: Backend) => t.run((ctx) => ctx.db.query('users').collect());
const send = async (t: Backend, email: string, locale: 'ko' | 'en' | 'ja' = 'en') => {
  await t.action(api.emailCodes.sendEmailCode, { email, locale });
  return mails.at(-1)!.code;
};
const enter = (t: Backend, email: string, code: string) =>
  t.mutation(api.emailCodes.signInWithEmailCode, { email, code });
const wrong = (code: string) => (code[0] === '9' ? '0' : '9') + code.slice(1);
const invalid = { status: 'error', error: 'INVALID_CODE' } as const;
const blocked = { status: 'error', error: 'TOO_MANY_ATTEMPTS' } as const;

async function whoIs(t: Backend, email: string, code: string) {
  const result = await enter(t, email, code);
  if (result.status !== 'complete') throw new Error(result.error);
  const me = await withToken(t, result.tokens.accessToken).query(api.users.query.currentUser, {});
  return me?._id;
}

describe('an emailed code', () => {
  test('signs a returning member in to their own account', async () => {
    const t = createBackend();
    const { userId } = await addMember(t, 'Ada');
    expect(await whoIs(t, 'ada@example.com', await send(t, ' Ada@Example.com '))).toBe(userId);
    expect(mails[0].to).toBe('ada@example.com');
    expect(await users(t)).toHaveLength(1);
  });

  test('creates a member only once it is entered', async () => {
    const t = createBackend();
    const code = await send(t, 'new@example.com');
    expect(await users(t)).toEqual([]);
    const id = await whoIs(t, 'new@example.com', code);
    const [user] = await users(t);
    expect(user).toMatchObject({ _id: id, email: 'new@example.com' });
    expect(user.emailVerificationTime).toBeNumber();
    expect(await whoIs(t, 'new@example.com', await send(t, 'new@example.com'))).toBe(id!);
  });

  test('is written in the language of the page', async () => {
    const t = createBackend();
    for (const locale of ['ko', 'en', 'ja'] as const) await send(t, 'a@example.com', locale);
    expect(new Set(mails.map(({ subject }) => subject)).size).toBe(3);
  });

  test('works once, for its own address, and is stored only as a hash', async () => {
    const t = createBackend();
    const code = await send(t, 'a@example.com');
    await send(t, 'b@example.com');
    const stored = await t.run((ctx) => ctx.db.query('emailCodes').collect());
    expect(JSON.stringify(stored)).not.toContain(code);
    expect(await enter(t, 'b@example.com', code)).toEqual(invalid);
    expect(await enter(t, 'a@example.com', wrong(code))).toEqual(invalid);
    expect((await enter(t, 'a@example.com', code)).status).toBe('complete');
    expect(await enter(t, 'a@example.com', code)).toEqual(invalid);
  });

  test('stops working after 15 minutes, or once a new one is sent', async () => {
    const t = createBackend();
    const first = await send(t, 'a@example.com');
    const second = await send(t, 'a@example.com');
    if (first !== second) expect(await enter(t, 'a@example.com', first)).toEqual(invalid);
    setSystemTime(Date.now() + 15 * 60_000 + 1);
    expect(await enter(t, 'a@example.com', second)).toEqual(invalid);
  });

  test('cannot be guessed: ten wrong tries close the address, a new code does not reopen it', async () => {
    const t = createBackend();
    const code = await send(t, 'a@example.com');
    for (let i = 0; i < 10; i++) {
      expect(await enter(t, 'a@example.com', wrong(code))).toEqual(invalid);
    }
    expect(await enter(t, 'a@example.com', code)).toEqual(blocked);
    expect(await enter(t, 'a@example.com', await send(t, 'a@example.com'))).toEqual(blocked);
    // Other members are not affected, and the address opens again by itself.
    expect((await enter(t, 'b@example.com', await send(t, 'b@example.com'))).status).toBe(
      'complete',
    );
    setSystemTime(Date.now() + 60 * 60_000);
    expect((await enter(t, 'a@example.com', await send(t, 'a@example.com'))).status).toBe(
      'complete',
    );
  });

  test('is not sent without end, or to something that is no address', async () => {
    const t = createBackend();
    for (let i = 0; i < 10; i++) await send(t, 'a@example.com');
    await expect(send(t, 'a@example.com')).rejects.toThrow('errors.auth.tooManyAttempts');
    await expect(send(t, 'nobody')).rejects.toThrow('errors.auth.emailInvalid');
    expect(mails).toHaveLength(10);
  });
});

describe('a GitHub sign-in', () => {
  const profile = {
    id: '1001',
    login: 'ada',
    name: 'Ada',
    email: 'ada@example.com',
    emailVerified: true,
    avatarUrl: 'https://example.com/a.png',
  };
  const member = (t: Backend, changes: Partial<typeof profile> = {}) =>
    t.mutation(internal.members.fromGithub, {
      method: { name: 'github', profile: { ...profile, ...changes } },
    });

  test('joins the member whose verified email it is', async () => {
    const t = createBackend();
    const { userId } = await addMember(t, 'Ada');
    expect(await member(t, { email: 'Ada@Example.com' })).toBe(userId);
  });

  test('never joins by an email that either side has not verified', async () => {
    const t = createBackend();
    const { userId } = await addMember(t, 'Ada');
    expect(await member(t, { emailVerified: false })).not.toBe(userId);
    const claimed = await t.run((ctx) => ctx.db.insert('users', { email: 'eve@example.com' }));
    expect(await member(t, { email: 'eve@example.com' })).not.toBe(claimed);
  });

  test('refreshes the name and picture but not the email', async () => {
    const t = createBackend();
    const { userId } = await addMember(t, 'Ada');
    await t.mutation(internal.members.updateFromGithub, {
      method: { name: 'github', profile: { ...profile, name: 'Ada L', email: 'x@example.com' } },
      userId,
    });
    const [user] = await users(t);
    expect(user).toMatchObject({
      name: 'Ada L',
      image: profile.avatarUrl,
      email: 'ada@example.com',
    });
  });
});

test('GitHub accounts of Convex Auth 1 keep their member, however often they are copied', async () => {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const account = (userId: Id<'users'>, provider: string, providerAccountId: string) =>
    t.run((ctx) => ctx.db.insert('authAccounts', { userId, provider, providerAccountId }));
  await account(ada.userId, 'github', '1001');
  await account(eve.userId, 'github', '1002');
  await account(eve.userId, 'resend-otp-ko', 'eve@example.com');

  const migrate = () => t.mutation(internal.members.migrateGithubAccounts, {});
  expect(await migrate()).toEqual({ copied: 2, present: 0, conflicts: 0 });
  expect(await migrate()).toEqual({ copied: 0, present: 2, conflicts: 0 });
  const owner = await t.query(components.authGithub.provider.getUserIdByAccount, {
    providerAccountId: '1001',
  });
  expect(owner).toBe(ada.userId);
});

describe('a session', () => {
  test('ends for good when the member signs out', async () => {
    const t = createBackend();
    const ada = await addMember(t, 'Ada');
    const other = await signIn(t, ada.userId);
    await t.mutation(api.auth.signOut, { refreshToken: ada.tokens.refreshToken });
    expect(await ada.as.query(api.users.query.currentUser, {})).toBeNull();
    expect((await other.as.query(api.users.query.currentUser, {}))?._id).toBe(ada.userId);
  });

  test('of Convex Auth 1 is reported as over', async () => {
    const t = createBackend();
    expect(await t.action(api.auth.signIn, { refreshToken: 'id|token' })).toEqual({ tokens: null });
    await expect(t.action(api.auth.signIn, { provider: 'github' })).rejects.toThrow('Reload');
  });
});
