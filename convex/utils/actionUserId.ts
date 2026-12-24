import { getAuthUserId } from '@convex-dev/auth/server';
import type { ActionCtx, QueryCtx } from '../_generated/server';

/**
 * `getAuthUserId` for actions. It works in them, but Convex Auth 2.1.0 types its
 * argument after the `runQuery` of a query, which takes one more option.
 */
export const getActionUserId = (ctx: Pick<ActionCtx, 'auth' | 'runQuery'>) =>
  getAuthUserId(ctx as unknown as Pick<QueryCtx, 'auth' | 'runQuery'>);
