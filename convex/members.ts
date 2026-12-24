import { vGithubProfile } from '@convex-dev/auth/methods/github/server';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';

const DAY = 24 * 60 * 60;

export const sessionLifetime = {
  accessTokenTtlSeconds: 60 * 60,
  refreshInactivityTimeoutSeconds: 30 * DAY,
  sessionMaxLifetimeSeconds: 30 * DAY,
};

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

const account = (ctx: QueryCtx, provider: string, providerAccountId: string) =>
  ctx.db
    .query('authAccounts')
    .withIndex('providerAndAccountId', (q) =>
      q.eq('provider', provider).eq('providerAccountId', providerAccountId),
    )
    .unique();

// The last three are from Convex Auth 1, which had one per language.
const EMAIL_PROVIDERS = ['email', 'resend-otp-ko', 'resend-otp-en', 'resend-otp-ja'];

/**
 * The one member who has proved that this address is theirs. Version 1 added an
 * account as soon as a code was asked for, so only a verified one counts.
 */
async function findByEmail(ctx: QueryCtx, email: string): Promise<Id<'users'> | null> {
  // Where a member gets codes stays theirs, though GitHub may give another address.
  for (const provider of EMAIL_PROVIDERS) {
    const known = await account(ctx, provider, email);
    if (known?.emailVerified === email) return known.userId;
  }
  const owners = await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .filter((q) => q.neq(q.field('emailVerificationTime'), undefined))
    .take(2);
  return owners.length === 1 ? owners[0]._id : null;
}

/** The member to sign in once `email` is proved, created on their first visit. */
export const memberForEmail = async (ctx: MutationCtx, email: string): Promise<Id<'users'>> =>
  (await findByEmail(ctx, email)) ??
  (await ctx.db.insert('users', { email, emailVerificationTime: Date.now() }));

/** Record that this member gets codes at this address. */
export async function rememberEmail(ctx: MutationCtx, email: string, userId: Id<'users'>) {
  if (await account(ctx, 'email', email)) return;
  await ctx.db.insert('authAccounts', {
    userId,
    provider: 'email',
    providerAccountId: email,
    emailVerified: email,
  });
}

const githubMethod = v.object({ name: v.literal('github'), profile: vGithubProfile });

/**
 * The member for a GitHub account that Convex Auth 2 has not seen yet: its owner
 * since version 1, else whoever uses its verified email, else someone new.
 */
export const fromGithub = internalMutation({
  args: { method: githubMethod },
  returns: v.id('users'),
  handler: async (ctx, { method: { profile } }) => {
    const known = await account(ctx, 'github', profile.id);
    if (known) {
      // Version 1 may have stored another of their addresses, which
      // `updateFromGithub` is about to replace. Codes sent there must still find them.
      const email = (await ctx.db.get(known.userId))?.email;
      if (email && (await findByEmail(ctx, email)) === known.userId) {
        await rememberEmail(ctx, normalizeEmail(email), known.userId);
      }
      return known.userId;
    }
    if (profile.email && profile.emailVerified) {
      return await memberForEmail(ctx, normalizeEmail(profile.email));
    }
    return await ctx.db.insert('users', {
      email: profile.email && normalizeEmail(profile.email),
    });
  },
});

/** Runs on every GitHub sign-in, so the member's details follow their GitHub account. */
export const updateFromGithub = internalMutation({
  args: { method: githubMethod, userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { method: { profile }, userId }) => {
    await ctx.db.patch(userId, { name: profile.name ?? profile.login, image: profile.avatarUrl });
    if (!profile.email || !profile.emailVerified) return null;
    const email = normalizeEmail(profile.email);
    const owner = await findByEmail(ctx, email);
    if (owner === null || owner === userId) {
      await ctx.db.patch(userId, { email, emailVerificationTime: Date.now() });
    }
    return null;
  },
});
