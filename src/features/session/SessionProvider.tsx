import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, View } from 'react-native';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { canTellTabs, onSignOutElsewhere } from '@/lib/tabs';
import { useTheme } from '@/theme/useTheme';
import { checkOpenSession, hasCookieSession, recheckCookieSession } from '@/features/auth/api';
import { SessionCheck } from './SessionCheck';
import { useSession } from './useSession';

export { useSession };

/** At start-up, and again from "Try again". */
export const checkSession = () => session.restore(hasCookieSession);

export function SessionProvider({ children }: { children: ReactNode }) {
  // A browser that cannot tell its tabs apart hides the page while it asks who is signed in.
  const [cover, setCover] = useState<'loading' | 'unavailable' | null>(null);
  const { colors } = useTheme();

  const recheck = async () => {
    const { status, signOutReason } = session.getState();
    if (status === 'signedOut' && (signOutReason === 'unverified' || signOutReason === 'stillOpen')) {
      const found = await checkOpenSession();
      // Signed in or out meanwhile, or no answer: leave the screen as it is.
      if (session.getState().signOutReason !== signOutReason || found === 'unanswered') return;
      await session.signOut(found === 'open' ? 'stillOpen' : 'endedHere');
      return;
    }
    if (status !== 'signedIn') return;
    if (!canTellTabs) setCover('loading');
    const found = await recheckCookieSession();
    if (found === 'ended') await session.signOut('expired');
    // Another person's session: start over, so nothing of the previous one stays in memory.
    else if (found === 'otherAccount') window.location.reload();
    else setCover(found === 'unanswered' && !canTellTabs ? 'unavailable' : null);
  };

  useEffect(() => {
    // Signing out (by the user or because the session expired) drops every
    // cached response so no account data outlives the session.
    const unsubscribe = session.subscribe((state) => {
      if (state.status !== 'signedOut') return;
      queryClient.clear();
      setCover(null);
    });
    // Only a phone can get here by throwing (secure storage); the web check reports "unavailable".
    checkSession().catch(() => session.signOut(null));
    if (Platform.OS !== 'web') return unsubscribe;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void recheck();
    };
    const unlisten = onSignOutElsewhere(() => {
      const { status } = session.getState();
      if (status === 'signedIn' || status === 'unavailable') void session.signOut('user');
    });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      unsubscribe();
      unlisten();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return (
    <>
      {children}
      {cover ? (
        <Modal visible transparent>
          {/* Opaque to the edges: nothing of the page behind may show. */}
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <SessionCheck state={cover} onRetry={() => void recheck()} />
          </View>
        </Modal>
      ) : null}
    </>
  );
}
