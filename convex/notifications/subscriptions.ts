import { components } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { sessionLifetime } from '../members';

/** The caller's session, or `undefined` when it is over. */
export async function currentSessionId(ctx: QueryCtx): Promise<string | undefined> {
  const sessionId = (await ctx.auth.getUserIdentity())?.subject;
  const live = sessionId && (await ctx.runQuery(components.auth.public.getSession, { sessionId }));
  return live ? sessionId : undefined;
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
  if (active.length === 0) return [];

  // An expired session stays in the list until something removes it.
  const oldest = Date.now() - sessionLifetime.sessionMaxLifetimeSeconds * 1000;
  const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId });
  const live = new Set(
    sessions.filter(({ creationTime }) => creationTime > oldest).map(({ sessionId }) => sessionId),
  );
  return active.filter(({ sessionId }) => sessionId !== undefined && live.has(sessionId));
}
