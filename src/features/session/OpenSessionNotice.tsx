import { useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { signOutThisBrowser } from '@/features/auth/api';
import type { SignOutReason } from '@/lib/session';

const UNCONFIRMED = 'We could not confirm that you are signed out. Check your connection and try again.';

/** Web build. */
const OPEN_SESSION: Partial<Record<NonNullable<SignOutReason>, string>> = {
  stillOpen: 'This browser is still signed in to an account.',
  unverified: 'We could not check your sign-in. You may still be signed in on this browser.',
  refused: 'This account cannot be used in the app right now. You may still be signed in on this browser.',
};

export function SignOutBrowserButton() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    setBusy(true);
    setFailed(false);
    const done = await signOutThisBrowser();
    setBusy(false);
    setFailed(!done);
  };
  return (
    <>
      {failed ? <Notice tone="error" message={UNCONFIRMED} /> : null}
      <Button label="Sign out of this browser" variant="secondary" loading={busy} onPress={() => void signOut()} />
    </>
  );
}

/** On the signed-out screens: what a sign-out could not finish, or an earlier account that may still open. */
export function OpenSessionNotice({ reason }: { reason: SignOutReason }) {
  if (reason === 'deletionUnconfirmed') {
    return <Notice tone="warning" message="We could not confirm that your deletion request was received. Check your email or messages before you sign in again: signing in cancels a deletion." />;
  }
  if (reason === 'endedHere') return <Notice tone="success" message="You are signed out of this browser." />;
  if (reason === 'unconfirmed') {
    return <Notice tone="warning" message="You are signed out on this phone. We could not tell our server. You can end this device under Signed-in devices the next time you sign in." />;
  }
  if (reason === 'tokenKept') return <Notice tone="warning" message="You are signed out. This phone could not delete its saved sign-in, which no longer works." />;
  if (reason === 'tokenKeptUnconfirmed') {
    return <Notice tone="error" message="This phone could not delete your saved sign-in, and we could not tell our server. The app may open signed in again. If it does, sign out again." />;
  }
  const message = reason ? OPEN_SESSION[reason] : undefined;
  if (!message) return null;
  return (
    <>
      <Notice tone="warning" message={message} />
      <SignOutBrowserButton />
    </>
  );
}
