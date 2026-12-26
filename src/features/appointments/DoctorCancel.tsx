/**
 * The doctor cancels a visit of their own patient (booking fees wording 4, last part). "Cancel visit" is offered only when
 * the server's read of the visit does, and nothing is claimed until the server answers or the visit says so.
 * No refund amount is shown or promised. A visit of the doctor's own as a patient is left to the patient part.
 */
import { ApiError } from '@mediconnect/api-client';
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, ChoiceGroup, Notice, StateView } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { focusElement } from '@/features/hmo/focus';
import type { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { cancelVisit, fetchVisit, visitKeys, type Appointment, type AppointmentDetail } from './api';
import { when } from './copy';
import { paysAtClinic } from './money';
import { Heading, Outcome, type Note, type Result } from './Outcome';

const REASONS = [
  { value: 'DOCTOR_UNAVAILABLE', label: 'The doctor is not available' },
  { value: 'CLINIC_CLOSED', label: 'The clinic is closed' },
  { value: 'OTHER', label: 'Other reason' },
] as const;
type Reason = (typeof REASONS)[number]['value'];

/** A request that waits for the clinic is declined, not cancelled; the rest are over. The server decides for these. */
export const mayHaveCancel = (status: Appointment['status']) => ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'INTERRUPTED'].includes(status);

const DONE: Result = { tone: 'success', text: 'The visit is cancelled.' };
const NOT_HERE = 'You cannot cancel this visit here. If it is your own visit, or of someone you act for, use the patient part of the app. Otherwise ask the clinic.';
const UNKNOWN = 'We do not know whether the cancellation went through. Press "Cancel visit" again; it will not cancel twice.';
const NOT_CHECKED = 'We could not check this visit. It may or may not be cancelled. Try again.';

/** Why the server would not cancel, from the visit as it is now (undefined: it could not be read). */
function closedText(status: Appointment['status'] | undefined): string {
  if (status === 'CANCELLED') return 'This visit was already cancelled, so nothing changed.';
  if (status === 'IN_PROGRESS' || status === 'COMPLETED') return 'This visit has already started, so it cannot be cancelled.';
  return 'This visit can no longer be cancelled, so nothing changed. Check your appointments below.';
}

interface Props {
  visit: Appointment;
  offline: boolean;
  /** Held by the screen, so the same choice keeps its key after this is closed and opened again. */
  keys: IntentKeys;
  onClose: () => void;
  /** The end of it, shown by the screen: the visit's row may move or go. */
  onResult: (result: Result) => void;
}

export function DoctorCancel({ visit, offline, keys, onClose, onResult }: Props) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: visitKeys.one(visit.id), queryFn: () => fetchVisit(visit.id), staleTime: 0, refetchOnMount: 'always' });
  const [step, setStep] = useState<'options' | 'reading' | 'ask'>('options');
  const [reason, setReason] = useState<Reason | null>(null);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  // While the outcome is unknown the reason is locked, so a retry is the same request.
  const [unknown, setUnknown] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const sending = useRef(false);
  // "Keep visit" removes itself: focus goes back to "Cancel visit".
  const refocus = useRef(false);
  const opener = (element: ComponentRef<typeof View> | null) => {
    if (element && refocus.current) {
      refocus.current = false;
      focusElement(element);
    }
  };

  const fail = (text: string) => setNote({ at: 'cancel', tone: 'error', text });
  const done = (result: Result) => {
    onResult(result);
    onClose();
    void queryClient.invalidateQueries({ queryKey: visitKeys.all });
  };
  /** Only a read that answered now counts. */
  const read = async (): Promise<AppointmentDetail | undefined> => {
    // Offline the read would only wait, with the button spinning.
    if (!onlineManager.isOnline()) return undefined;
    const result = await detail.refetch();
    return result.isSuccess ? result.data : undefined;
  };

  /** The question names the visit's time, so it is read again first. */
  const ask = async () => {
    setNote(null);
    setReason(null);
    setReasonError('');
    setStep('reading');
    const fresh = await read();
    setStep(fresh?.allowed_actions.includes('cancel') ? 'ask' : 'options');
  };

  const cancel = async () => {
    if (sending.current) return;
    if (!reason) return setReasonError('Choose a reason.');
    sending.current = true;
    setBusy(true);
    setNote(null);
    const intent = `cancel|${visit.id}|${reason}`;
    try {
      await cancelVisit(visit.id, { reason }, keys.keyFor(intent));
      keys.settle(intent, false);
      done(DONE);
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') {
        const status = (await read())?.status;
        done(unknown && status === 'CANCELLED' ? DONE : { tone: 'error', text: closedText(status) });
      } else if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        done({ tone: 'error', text: NOT_HERE });
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        fail('The visit was being changed at the same time. Please try again.');
      } else if (inDoubt(error)) {
        setUnknown(true);
        // The visit first: it may already say what happened.
        const fresh = await read();
        if (!fresh) fail(NOT_CHECKED);
        else if (fresh.status === 'CANCELLED') done(DONE);
        else if (fresh.allowed_actions.includes('cancel')) fail(UNKNOWN);
        else done({ tone: 'error', text: closedText(fresh.status) });
      } else {
        if (error instanceof ApiError && error.status === 422) setUnknown(false);
        fail(userMessage(error));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  /** Leaving an unanswered cancellation: the visit itself says what happened. */
  const check = async () => {
    setBusy(true);
    const fresh = await read();
    setBusy(false);
    if (!fresh) return fail(NOT_CHECKED);
    if (fresh.status === 'CANCELLED') return done(DONE);
    if (!fresh.allowed_actions.includes('cancel')) return done({ tone: 'error', text: closedText(fresh.status) });
    setUnknown(false);
    setStep('options');
    setNote({ at: 'cancel', tone: 'info', text: 'This visit is still booked: no cancellation is recorded.' });
  };

  const d = detail.data;
  if (step === 'ask' && d) {
    // Online money is possible only for a priced self-pay visit that is not to be paid at the clinic.
    const online = d.payer_type === 'SELF_PAY' && d.fee.amount > 0 && !paysAtClinic(d);
    return (
      <View style={styles.panel}>
        <Heading>Cancel this visit?</Heading>
        <Text style={styles.body}>{`The visit of ${d.patient.first_name} ${d.patient.last_name} on ${when(d.starts_at)} is cancelled and the time is released. This cannot be undone.`}</Text>
        {d.has_open_reschedule_proposal ? <Text style={styles.body}>A new time was proposed for this visit. Cancelling closes that proposal.</Text> : null}
        {online ? <Notice tone="warning" message="If the patient paid online, a refund request goes to MediConnect Finance." /> : null}
        <ChoiceGroup<Reason>
          label="Reason"
          variant="list"
          disabled={unknown || busy}
          value={reason}
          onChange={(r) => {
            setReason(r);
            setReasonError('');
          }}
          options={REASONS}
          error={reasonError || undefined}
        />
        <Outcome note={note} />
        <Button label="Cancel visit" variant="danger" loading={busy} disabled={offline} onPress={cancel} />
        {unknown ? (
          <Button label="Check this visit" variant="secondary" disabled={busy || offline} onPress={check} />
        ) : (
          <Button label="Keep visit" variant="secondary" disabled={busy} onPress={() => { refocus.current = true; setNote(null); setStep('options'); }} />
        )}
      </View>
    );
  }

  // What was read before this was opened may be old: it is not acted on until it was read again.
  const checking = step === 'reading' || (!detail.isError && (!d || !detail.isFetchedAfterMount));
  return (
    <View style={styles.panel}>
      <Outcome note={note} />
      {checking ? (
        offline ? <StateView state="error" message="You are offline. Connect to cancel a visit." /> : <StateView state="loading" message="Checking this visit" />
      ) : detail.isError ? (
        <StateView state="error" message="We could not check this visit." onRetry={() => detail.refetch()} />
      ) : d?.cancellation_preview ? (
        // The server sends the outcome of a cancel only to the patient or their guardian.
        <Notice tone="info" message="This is your own visit, or that of someone you act for. Cancel it in the patient part of the app." />
      ) : d?.allowed_actions.includes('cancel') ? (
        <Button ref={opener} label="Cancel visit" variant="danger" disabled={offline} onPress={ask} />
      ) : (
        <Notice tone="info" message="You cannot cancel this visit here." />
      )}
      <Button label="Close options" variant="secondary" onPress={onClose} />
    </View>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ panel: { gap: space[2] }, body: { ...typography.body, color: c.textPrimary } });
