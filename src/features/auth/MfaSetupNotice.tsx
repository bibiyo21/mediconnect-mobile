import { useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { endLimitedSession } from './api';

/** A staff account without two-step verification: what to say, and the retry if its session stayed open. */
export function MfaSetupNotice({ leftOpen }: { leftOpen: boolean }) {
  const [open, setOpen] = useState(leftOpen);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    setOpen(!(await endLimitedSession()));
    setBusy(false);
  };
  return (
    <>
      <Notice tone="error" message="This account needs two-step verification set up, which is not available in the patient app." />
      {open ? (
        <>
          <Notice tone="error" message="We could not finish signing you out of this browser, so the session can stay open until it expires." />
          <Button label="Try signing out again" variant="secondary" loading={busy} onPress={() => void retry()} />
        </>
      ) : null}
    </>
  );
}
