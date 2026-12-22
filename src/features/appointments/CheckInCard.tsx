/**
 * Arriving for an in-person visit. The clinic's staff check the patient in (the server has no self check-in), so this
 * says what to show at the desk and reads the visit again to see whether they have.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice } from '@/components/ui';
import { focusElement } from '@/features/hmo/focus';
import { timeoutSignal } from '@/lib/config';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import type { AppointmentDetail } from './api';
import { when } from './copy';

export const NOT_CHECKED_IN = 'The clinic has not recorded your check-in yet.';
export const CHECK_IN_UNREAD = 'We could not check just now. Try again.';

const serverNow = (skew = 0) => Date.now() + skew;

interface Props {
  visit: AppointmentDetail;
  offline: boolean;
  /** Reads the visit again; undefined when it could not be read. */
  onRefresh: () => Promise<AppointmentDetail | undefined>;
}

export function CheckInCard({ visit, offline, onRefresh }: Props) {
  const styles = useThemedStyles(createStyles);
  // Only the patient's own press shows as busy, not the reads made in the background.
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string } | null>(null);
  const [pressed, setPressed] = useState(false);
  // Set only when the press itself found the check-in: a later background read must not move the focus.
  const [moveFocus, setMoveFocus] = useState(false);
  const found = useRef<ComponentRef<typeof View>>(null);
  const checkedIn = visit.checked_in_at
    ? `Checked in on ${when(visit.checked_in_at)}.${visit.status === 'CHECKED_IN' ? ' Wait for the clinic to call you.' : ''}`
    : null;
  // What the press brought back. iOS has no live region, so it is said there.
  const answer = pressed ? (checkedIn ?? result?.text ?? null) : null;

  useEffect(() => {
    if (answer && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(answer);
  }, [answer, result]);
  // The button is gone once checked in: focus moves to the answer.
  useEffect(() => {
    if (moveFocus && checkedIn) focusElement(found.current);
  }, [moveFocus, checkedIn]);

  // Nothing to arrive at online, and a visit waiting for a new time should not send the patient to the clinic.
  const waiting = visit.status === 'CONFIRMED' && visit.location !== null && !visit.needs_rescheduling;
  if (!checkedIn && !waiting) return null;
  // The server's clock: a visit nobody closed stays "Confirmed" after its time.
  const passed = Date.parse(visit.ends_at) <= serverNow(visit.skew);

  const refresh = async () => {
    setBusy(true);
    setPressed(true);
    setResult(null);
    // A stalled connection must not leave the button busy.
    const signal = timeoutSignal();
    const fresh = await Promise.race([onRefresh(), new Promise<undefined>((resolve) => signal.addEventListener('abort', () => resolve(undefined)))]);
    setMoveFocus(Boolean(fresh?.checked_in_at));
    setResult({ text: fresh ? NOT_CHECKED_IN : CHECK_IN_UNREAD });
    setBusy(false);
  };

  return (
    <Card title="Check-in">
      {checkedIn ? (
        <View ref={found} accessible tabIndex={-1}>
          <Notice tone="success" message={checkedIn} />
        </View>
      ) : (
        <>
          {passed ? (
            <Text style={styles.body}>The time of this visit has passed. Contact the clinic.</Text>
          ) : (
            <>
              <Text style={styles.body}>When you arrive, show this reference at the desk:</Text>
              <Text style={styles.reference} selectable>{visit.reference_code}</Text>
              <Text style={styles.body}>The clinic’s staff check you in. You cannot check in from the app.</Text>
            </>
          )}
          {answer ? <Notice tone="info" message={answer} /> : null}
          <Button label="Refresh check-in status" variant="secondary" loading={busy} disabled={offline} onPress={() => void refresh()} />
        </>
      )}
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, reference: { ...typography.heading, color: c.textPrimary } });
