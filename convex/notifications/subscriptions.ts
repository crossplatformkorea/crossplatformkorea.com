import { getAuthSessionId } from '@convex-dev/auth/server';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/** The caller's session, or `undefined` when its token names none. */
export async function currentSessionId(ctx: QueryCtx): Promise<Id<'authSessions'> | undefined> {
  const sessionId = await getAuthSessionId(ctx);
  return (sessionId && ctx.db.normalizeId('authSessions', sessionId)) || undefined;
}

/**
 * Where a member's notifications may be shown: subscribed browsers that are
 * still signed in. The next person to use a signed-out browser must not see
 * them, however the session ended.
 */
export async function liveSubscriptions(
  ctx: QueryCtx,
  userId: Id<'users'>,
): Promise<Doc<'pushSubscriptions'>[]> {
  // A member has only a few browsers, so read them all and pick.
  const all = await ctx.db
    .query('pushSubscriptions')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .collect();
  const active = all.filter(({ isActive }) => isActive);
  const live = await Promise.all(
    active.map(async ({ sessionId }) => {
      const session = sessionId && (await ctx.db.get(sessionId));
      return session && session.expirationTime > Date.now();
    }),
  );
  return active.filter((_, index) => live[index]);
}
