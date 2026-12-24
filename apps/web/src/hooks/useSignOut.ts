import { useCallback } from 'react';
import { useAuthActions } from '@convex-dev/auth/react';
import { ConvexHttpClient } from 'convex/browser';
import { useConvex } from 'convex/react';
import { api } from '@convex/_generated/api';

/**
 * Sign out, or throw while the server cannot be reached. Convex Auth would only
 * forget the session in this browser then: it would stay alive on the server, and
 * the member's notifications would keep appearing here.
 */
export function useSignOut() {
  const { url } = useConvex();
  const { signOut } = useAuthActions();
  return useCallback(async () => {
    await new ConvexHttpClient(url).query(api.auth.isAuthenticated);
    await signOut();
  }, [url, signOut]);
}
