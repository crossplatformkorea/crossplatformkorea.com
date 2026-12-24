import { setupConvexAuth } from '@convex-dev/auth/server';
import { setupGithub } from '@convex-dev/auth/methods/github/server';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import { action } from './_generated/server';
import { sessionLifetime } from './members';

const auth = setupConvexAuth({ component: components.auth, ...sessionLifetime });
export const { signOut, refreshSession, isAuthenticated } = auth;

export const { startSignInWithGithub, completeSignInWithGithub } = setupGithub(auth, {
  component: components.authGithub,
  allowedRedirectOrigins: [process.env.SITE_URL ?? 'http://localhost:5173'],
}).attachUserCallbacks({
  createUser: internal.members.fromGithub,
  onSignIn: internal.members.updateFromGithub,
});

/**
 * A tab that was open when the site moved to Convex Auth 2 (December 2026) still
 * refreshes its session here. Tell it that the session is over, so it shows the
 * signed-out page instead of failing. Can go once no such tab is left.
 */
export const signIn = action({
  args: v.any(),
  returns: v.object({ tokens: v.null() }),
  handler: async (_ctx, args: { refreshToken?: string }) => {
    if (!args.refreshToken) throw new Error('Reload the page to sign in');
    return { tokens: null };
  },
});
