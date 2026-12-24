import { vGithubProfile } from '@convex-dev/auth/methods/github/server';
import { v } from 'convex/values';
import { components } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';

const DAY = 24 * 60 * 60;

export const sessionLifetime = {
  accessTokenTtlSeconds: 60 * 60,
  refreshInactivityTimeoutSeconds: 30 * DAY,
  sessionMaxLifetimeSeconds: 30 * DAY,
};

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** The one member who has proved that this address is theirs. */
async function memberWithEmail(ctx: QueryCtx, email: string) {
  const owners = await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .filter((q) => q.neq(q.field('emailVerificationTime'), undefined))
    .take(2);
  return owners.length === 1 ? owners[0] : null;
}

/** The member to sign in once `email` is proved, created on their first visit. */
export async function memberForEmail(ctx: MutationCtx, email: string): Promise<Id<'users'>> {
  const member = await memberWithEmail(ctx, email);
  return (
    member?._id ?? (await ctx.db.insert('users', { email, emailVerificationTime: Date.now() }))
  );
}

const githubMethod = v.object({ name: v.literal('github'), profile: vGithubProfile });

/**
 * The member for a GitHub account that signs in for the first time: whoever
 * already uses its verified email, or someone new.
 */
export const fromGithub = internalMutation({
  args: { method: githubMethod },
  returns: v.id('users'),
  handler: async (ctx, { method: { profile } }) => {
    if (profile.email && profile.emailVerified) {
      return await memberForEmail(ctx, normalizeEmail(profile.email));
    }
    return await ctx.db.insert('users', {
      email: profile.email && normalizeEmail(profile.email),
    });
  },
});

/** Runs on every GitHub sign-in. The email stays: it is how a code finds the member. */
export const updateFromGithub = internalMutation({
  args: { method: githubMethod, userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { method: { profile }, userId }) => {
    await ctx.db.patch(userId, { name: profile.name ?? profile.login, image: profile.avatarUrl });
    return null;
  },
});

/**
 * Copy the GitHub accounts of Convex Auth 1 to version 2, so their owners stay
 * the same members. Email accounts need no copy: a code finds its member by the
 * verified email. Safe to repeat; `conflicts` must be 0.
 */
export const migrateGithubAccounts = internalMutation({
  args: {},
  returns: v.object({ copied: v.number(), present: v.number(), conflicts: v.number() }),
  handler: async (ctx) => {
    const result = { copied: 0, present: 0, conflicts: 0 };
    const { getUserIdByAccount, _internal_dangerous_createAccount: createAccount } =
      components.authGithub.provider;
    for (const { provider, providerAccountId, userId } of await ctx.db
      .query('authAccounts')
      .collect()) {
      if (provider !== 'github') continue;
      const owner = await ctx.runQuery(getUserIdByAccount, { providerAccountId });
      if (owner === null) {
        await ctx.runMutation(createAccount, { providerAccountId, userId });
        result.copied++;
      } else if (owner === userId) {
        result.present++;
      } else {
        result.conflicts++;
      }
    }
    return result;
  },
});
