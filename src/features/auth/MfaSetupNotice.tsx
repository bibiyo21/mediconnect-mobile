import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Button, LinkButton, Notice } from '@/components/ui';
import { endLimitedSession } from './api';

/** Only a web address is opened; anything else counts as no address. */
function webAddress(value: string | null): string | null {
  try {
    return value && ['http:', 'https:'].includes(new URL(value).protocol) ? value : null;
  } catch {
    return null;
  }
}

/** A staff account without two-step verification: what to say, and the retry if its session stayed open. */
export function MfaSetupNotice({ leftOpen, setupUrl }: { leftOpen: boolean; setupUrl: string | null }) {
  const url = webAddress(setupUrl);
  const [open, setOpen] = useState(leftOpen);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    setOpen(!(await endLimitedSession()));
    setBusy(false);
  };
  return (
    <>
      <Notice tone="error" message={`This account needs two-step verification set up, which is not available in the patient app. Set it up in the administration console${url ? `: ${url}` : '; ask your administrator.'}`} />
      {url ? <LinkButton label="Open the administration console" onPress={() => void WebBrowser.openBrowserAsync(url, { windowFeatures: 'noopener=yes,noreferrer=yes' }).catch(() => undefined)} /> : null}
      {open ? (
        <>
          <Notice tone="error" message="We could not finish signing you out of this browser, so the session can stay open until it expires." />
          <Button label="Try signing out again" variant="secondary" loading={busy} onPress={() => void retry()} />
        </>
      ) : null}
    </>
  );
}
