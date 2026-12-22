import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { hasCookieSession } from '@/features/auth/api';

/** Current session state (restoring, signedIn, signedOut + why). */
export function useSession() {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}

/** At start-up, and again from "Try again". */
export const checkSession = () => session.restore(hasCookieSession);

export function SessionProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Signing out (by the user or because the session expired) drops every
    // cached response so no account data outlives the session.
    const unsubscribe = session.subscribe((state) => {
      if (state.status === 'signedOut') queryClient.clear();
    });
    // Only a phone can get here by throwing (secure storage); the web check reports "unavailable".
    checkSession().catch(() => session.signOut(null));
    return unsubscribe;
  }, []);

  return children;
}
