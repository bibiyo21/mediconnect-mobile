import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { hasCookieSession, recheckCookieSession } from '@/features/auth/api';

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
    if (Platform.OS !== 'web') return unsubscribe;
    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || session.getState().status !== 'signedIn') return;
      const found = await recheckCookieSession();
      if (found === 'ended') await session.signOut('expired');
      // Another person's session: start over, so nothing of the previous one stays in memory.
      if (found === 'otherAccount') window.location.reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return children;
}
