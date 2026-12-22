import { useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { signOutThisBrowser } from '@/features/auth/api';
import type { SignOutReason } from '@/lib/session';

const UNCONFIRMED = 'We could not confirm that you are signed out. Check your connection and try again.';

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

/** Web build, on the signed-out screens: this browser may still open the earlier account. */
export function OpenSessionNotice({ reason }: { reason: SignOutReason }) {
  if (reason === 'endedHere') return <Notice tone="success" message="You are signed out of this browser." />;
  if (reason !== 'unverified' && reason !== 'stillOpen') return null;
  return (
    <>
      <Notice
        tone="warning"
        message={reason === 'stillOpen' ? 'This browser is still signed in to an account.' : 'We could not check your sign-in. You may still be signed in on this browser.'}
      />
      <SignOutBrowserButton />
    </>
  );
}
