/**
 * Cancel with a confirm step. The outcome shown is read again when the step opens, and the server refuses (409
 * refund_changed) if it no longer holds. An unanswered request is resent unchanged with the same Idempotency-Key.
 */
import { ApiError } from '@mediconnect/api-client';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, type View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, StateView } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { focusElement } from '@/features/hmo/focus';
import { readMoney } from '@/features/payments/mayHavePaid';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { cancelVisit, type AppointmentDetail, type CancelBody } from './api';
import { CANCEL_CLOSED, CANCEL_GONE, CANCEL_UNKNOWN, cancellationOutcome, CANCELLED, freeCancelText, REASONS, returnsByItself, type CancellationPreview } from './copy';
import { paysAtClinic } from './money';
import { Heading, Outcome, type Note, type Result } from './Outcome';

type Reason = (typeof REASONS)[number]['value'];
/** A copy of what was read for this confirmation, so a background reload cannot change it unnoticed. */
type Shown = 'reading' | 'failed' | { preview: CancellationPreview; mayHavePaid: boolean; refunded: boolean };

export interface PanelProps {
  visit: AppointmentDetail;
  offline: boolean;
  /** Reads the visit again; resolves to undefined when the read failed. */
  reload: () => Promise<AppointmentDetail | undefined>;
  open: boolean;
  /** Another action is open: do not offer this one next to it. */
  blocked: boolean;
  onOpen: (open: boolean) => void;
  note: Note | null;
  onNote: (note: Note | null) => void;
}

const settled = (v: AppointmentDetail): Result | null =>
  v.status === 'CANCELLED' ? { tone: 'success', text: CANCELLED } : v.allowed_actions.includes('cancel') ? null : { tone: 'error', text: CANCEL_GONE };

export function CancelPanel({ visit, offline, reload, open, blocked, onOpen, note, onNote }: PanelProps) {
  const styles = useThemedStyles(createStyles);
  const [keys] = useState(() => new IntentKeys());
  const [shown, setShown] = useState<Shown>('reading');
  const [reason, setReason] = useState<Reason | null>(null);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  // While the outcome is unknown the reason is locked, so a retry is the same request.
  const [unknown, setUnknown] = useState(false);
  // Only the latest read may answer: "Keep my visit" drops the one still on the way.
  const reading = useRef(0);
  // "Keep my visit" removes itself: focus goes back to "Cancel visit".
  const refocus = useRef(false);
  const opener = (element: ComponentRef<typeof View> | null) => {
    if (element && refocus.current) {
      refocus.current = false;
      focusElement(element);
    }
  };

  const say = (tone: Result['tone'], text: string, more: Partial<Note> = {}) => onNote({ at: 'cancel', tone, text, ...more });
  // The server offers a patient the outcome with the action; without it this screen does not cancel.
  const offered = visit.allowed_actions.includes('cancel') && Boolean(visit.cancellation_preview);

  const close = () => {
    reading.current += 1;
    setReasonError('');
    onOpen(false);
  };

  const read = async () => {
    const mine = ++reading.current;
    setShown('reading');
    const fresh = await reload();
    if (mine !== reading.current) return;
    if (!fresh) return setShown('failed');
    if (fresh.allowed_actions.includes('cancel') && fresh.cancellation_preview) {
      // Asked only where the answer speaks of money that may have been paid.
      // An HMO visit has no online payment to ask about.
      const asks = !fresh.cancellation_preview.refund_request_amount && ((fresh.payer_type === 'SELF_PAY' && fresh.fee.amount > 0) || paysAtClinic(fresh) || fresh.paid_online?.amount === 0);
      const money = asks ? await readMoney(fresh.id) : { mayHavePaid: true, refunded: false };
      if (mine === reading.current) setShown({ preview: fresh.cancellation_preview, ...money });
      return;
    }
    close();
    say('error', CANCEL_GONE);
  };

  const cancel = async () => {
    if (typeof shown === 'string') return;
    if (!reason) return setReasonError('Choose a reason.');
    setReasonError('');
    onNote(null);
    setBusy(true);
    // Null is a real value: there was nothing to refund when this was read.
    const body: CancelBody = { reason, expected_refund_eligibility: shown.preview.refund_eligibility, expected_refund_by_itself: returnsByItself(shown.preview) };
    const intent = `cancel|${visit.id}|${JSON.stringify(body)}`;
    try {
      await cancelVisit(visit.id, body, keys.keyFor(intent));
      keys.settle(intent, false);
      setUnknown(false);
      close();
      say('success', CANCELLED);
      await reload();
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      const code = error instanceof WalkInError ? error.reasonCode : null;
      if (code === 'refund_changed') {
        setUnknown(false);
        say('error', 'The refund outcome changed, so nothing was cancelled. Check it and confirm again.', { above: true });
        await read();
      } else if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') {
        setUnknown(false);
        close();
        say('error', code === 'patient_cancel_closed' ? CANCEL_CLOSED : CANCEL_GONE);
        await reload();
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        say('error', 'The visit was being changed at the same time. Please try again.');
      } else if (inDoubt(error)) {
        setUnknown(true);
        say('error', CANCEL_UNKNOWN, { settled });
        await reload();
      } else {
        if (error instanceof ApiError && error.status === 422) setUnknown(false);
        say('error', userMessage(error), unknown ? { settled } : {});
      }
    } finally {
      setBusy(false);
    }
  };

  /** Leaving an unanswered cancellation: the visit itself says what happened. */
  const check = async () => {
    setBusy(true);
    const fresh = await reload();
    setBusy(false);
    if (!fresh) return say('error', 'We still could not check this visit. It may or may not be cancelled. Try again.', { settled });
    const proven = settled(fresh);
    setUnknown(false);
    close();
    if (proven) say(proven.tone, proven.text);
    else say('info', 'This visit is still booked: no cancellation is recorded.');
  };

  if (!open) {
    return (
      <>
        <Outcome note={note} />
        {offered && !blocked ? (
          <Button
            ref={opener}
            label="Cancel visit"
            variant="danger"
            disabled={offline}
            onPress={() => {
              onNote(null);
              setUnknown(false);
              setReason(null);
              onOpen(true);
              void read();
            }}
          />
        ) : null}
      </>
    );
  }

  const preview = typeof shown === 'object' ? shown.preview : null;
  // Where the money goes back by itself, the free-cancellation time says nothing.
  const free = preview && !returnsByItself(preview) ? freeCancelText(preview) : null;
  return (
    <Card>
      <Heading>Cancel this visit?</Heading>
      <Text style={styles.body}>This cannot be undone.</Text>
      {note?.above ? <Outcome note={note} /> : null}
      {shown === 'reading' ? <StateView state="loading" message="Checking what cancelling would do" /> : null}
      {shown === 'failed' ? <StateView state="error" message="We could not check what cancelling would do, so nothing was cancelled." onRetry={read} /> : null}
      {preview ? <Notice tone="warning" message={cancellationOutcome(preview, visit.fee, paysAtClinic(visit), visit.paid_online, typeof shown === 'object' && shown.mayHavePaid, typeof shown === 'object' && shown.refunded)} /> : null}
      {free ? <Text style={styles.body}>{free}</Text> : null}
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
      {note && !note.above ? <Outcome note={note} /> : null}
      <Button label="Yes, cancel it" variant="danger" loading={busy} disabled={offline || typeof shown === 'string'} onPress={cancel} />
      {unknown ? (
        <Button label="Check this visit" variant="secondary" disabled={busy || offline} onPress={check} />
      ) : (
        <Button label="Keep my visit" variant="secondary" disabled={busy} onPress={() => { refocus.current = true; close(); }} />
      )}
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary } });
