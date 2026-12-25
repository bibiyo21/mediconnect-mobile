import { onlineManager } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Notice } from '@/components/ui';
import { session } from '@/lib/api';
import { MOVED_ACCOUNT, markMoved, takeMoved } from '@/lib/movedFlag';
import { queryClient } from '@/lib/queryClient';
import { canTellTabs, onTabNews, tellOtherTabs } from '@/lib/tabs';
import { size, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { clearPickedFiles } from '@/features/credentials/files';
import { checkOpenSession, hasCookieSession, recheckCookieSession, settleDeletion } from '@/features/auth/api';
import { SessionCheck } from './SessionCheck';
import { useSession } from './useSession';

export { useSession };

/** At start-up, and again from "Try again". */
export const checkSession = () =>
  session.restore(async () => {
    const shown = session.account;
    const signedIn = await hasCookieSession();
    // Another account than the one shown until now: nothing read for the earlier one stays (review-sentry H1).
    if (shown !== null && session.account !== null && session.account !== shown) queryClient.clear();
    return signedIn;
  });

/** A tab hidden for longer than this is covered until the server answers: someone else may be looking now. */
const LONG_HIDDEN_MS = 15 * 60_000;

// Signing out (by the user or because the session expired) drops every cached response, so no account data outlives
// the session. Here and not in the provider: a session can also end while the error screen stands in its place.
session.subscribe(({ status }) => {
  if (status !== 'signedOut') return;
  queryClient.clear();
  // A licence document chosen but not yet sent goes with the account.
  clearPickedFiles();
});

export function SessionProvider({ children }: { children: ReactNode }) {
  // A browser that cannot send its tabs a message hides the page while it asks who is signed in.
  const [cover, setCover] = useState<'loading' | 'unavailable' | 'refused' | null>(null);
  const { colors } = useTheme();
  /** Said once, after the page started over for another account. */
  const [moved, setMoved] = useState(() => Platform.OS === 'web' && takeMoved());
  /** The check on its way, if any (rule 5). `again`: something was doubted after it was sent. */
  const running = useRef<{ again: boolean; hide: boolean } | null>(null);
  const shownCover = useRef(cover);
  useEffect(() => {
    shownCover.current = cover;
  }, [cover]);

  const recheck = async (hide = !canTellTabs) => {
    const { status, signOutReason } = session.getState();
    if (status === 'signedOut' && (signOutReason === 'unverified' || signOutReason === 'refused' || signOutReason === 'stillOpen')) {
      const found = await checkOpenSession();
      // Signed in or out meanwhile, or no answer: leave the screen as it is.
      if (session.getState().signOutReason !== signOutReason || found === 'unanswered') return;
      await session.signOut(found === 'open' ? 'stillOpen' : 'endedHere');
      // Noticed here only: the other tabs may still show what they read earlier.
      if (found === 'ended') tellOtherTabs('changed');
      return;
    }
    if (status !== 'signedIn') return setCover(null);
    session.doubtAccount();
    if (hide) setCover('loading');
    if (running.current) {
      running.current.again = true;
      running.current.hide ||= hide;
      return;
    }
    const check = (running.current = { again: false, hide });
    let found: Awaited<ReturnType<typeof recheckCookieSession>>;
    /** A check of this run was answered "ended": only a later success takes that back. */
    let refusedOnce = false;
    let settled: boolean;
    do {
      check.again = false;
      found = await recheckCookieSession();
      // "Someone else" is final, and so is a second "ended". Any other answer may predate what was doubted meanwhile.
      settled = !check.again || found === 'otherAccount' || (found === 'ended' && refusedOnce);
      if (found === 'ended') {
        refusedOnce = true;
        // The server said no: nothing stays in view while asking once more.
        if (!settled) setCover('loading');
      }
    } while (!settled && session.getState().status === 'signedIn');
    running.current = null;
    if (refusedOnce && (found === 'unanswered' || found === 'refused')) found = 'ended';
    // Signed out meanwhile: nothing is left to cover, whatever the check says.
    if (session.getState().status !== 'signedIn') {
      session.endCheck();
      return setCover(null);
    }
    if (found === 'ended') await session.signOut('expired');
    // Another person's session: start over, so nothing of the previous one stays in memory.
    else if (found === 'otherAccount') {
      if (session.refusedWrite || session.unsent > 0) markMoved();
      window.location.reload();
    } else if (found === 'refused') setCover('refused');
    // Without an answer the account is not confirmed: cover, so nothing is read or typed under a doubt.
    else {
      // The same person after all: no action of theirs was lost to another account.
      if (found === 'unchanged') session.refusedWrite = false;
      setCover(found === 'unanswered' ? 'unavailable' : null);
    }
    // After the sign-out or reload above, so a waiting write sees it.
    session.endCheck();
  };

  useEffect(() => {
    const unsubscribe = session.subscribe((state) => {
      if (state.status !== 'signedOut') return;
      setCover(null);
      // The session it was about is over: the next person must not read it (review-6w11 m-3).
      setMoved(false);
      if (state.signOutReason === 'deletionUnconfirmed') void settleDeletion();
      // Ran out, or found signed out at start-up: the other tabs still show what they read earlier.
      if (state.signOutReason === 'expired' || state.signOutReason === 'deletionUnconfirmed' || state.signOutReason === 'deletionElsewhere' || state.signOutReason === null) tellOtherTabs('changed');
    });
    // A copy left by a run that ended before it could delete it.
    clearPickedFiles();
    // Web build: some request was answered 401. Cover the page and ask (rules in lib/session.ts).
    const unwatch = session.onDoubt(() => void recheck(true));
    // Another tab spoke while this one was starting up: its news may be newer than the start-up answer.
    let missed = false;
    // Only a phone can get here by throwing (secure storage); the web check reports "unavailable".
    checkSession()
      .then(() => {
        if (missed) void recheck(true);
      })
      .catch(() => session.signOut(null));
    // The provider goes away only when the error screen takes its place (review-sentry H1). Nobody then hears
    // who is signed in, so nothing read or asked for before may be shown or sent afterwards.
    const leave = () => {
      unwatch();
      unsubscribe();
      session.dropPending();
      queryClient.clear();
    };
    if (Platform.OS !== 'web') return leave;
    let hiddenSince: number | null = null;
    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        hiddenSince ??= Date.now();
        return;
      }
      const long = hiddenSince !== null && Date.now() - hiddenSince >= LONG_HIDDEN_MS;
      hiddenSince = null;
      void recheck(long || !canTellTabs);
    };
    // "We could not check" asks again by itself when the connection returns.
    const unnet = onlineManager.subscribe((online) => {
      if (online && shownCover.current === 'unavailable') void recheck(true);
    });
    const unlisten = onTabNews((news) => {
      if (news === 'deleting' || news === 'kept') {
        session.deletionElsewhere = news === 'deleting';
        return;
      }
      // Somebody may be signing in: a "Sign out of this browser" on its way must not reach their session.
      if (news === 'changed') session.stopLeaving();
      if (session.getState().status === 'restoring') {
        missed = true;
        return;
      }
      // Ran out, or someone signed in: cover the page and ask who it is, in every browser.
      if (news === 'changed') return void recheck(true);
      const { status } = session.getState();
      if (status === 'signedIn' || status === 'unavailable') void session.signOut('user');
    });
    document.addEventListener('visibilitychange', onVisible);
    // Windows side by side never hide: a window come back to asks too (as the public website does).
    const onFocus = () => {
      if (!running.current) void recheck();
    };
    window.addEventListener?.('focus', onFocus);
    return () => {
      window.removeEventListener?.('focus', onFocus);
      leave();
      unlisten();
      unnet();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return (
    <>
      {moved ? (
        <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
          <View style={{ width: '100%', maxWidth: size.contentMax, alignSelf: 'center', gap: space[2], padding: space[4] }}>
            <Notice tone="error" message={MOVED_ACCOUNT} />
            <Button label="Dismiss" variant="secondary" onPress={() => setMoved(false)} />
          </View>
        </SafeAreaView>
      ) : null}
      {children}
      {cover ? (
        <Modal visible transparent>
          {/* Opaque to the edges: nothing of the page behind may show. */}
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <SessionCheck state={cover} onRetry={() => void recheck(true)} />
          </View>
        </Modal>
      ) : null}
    </>
  );
}
