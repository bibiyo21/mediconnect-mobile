/**
 * Cancel with a confirm step. The outcome shown is read again when the step opens, and the server refuses (409
 * refund_changed) if it no longer holds. An unanswered request is resent unchanged with the same Idempotency-Key.
 */
import { ApiError } from '@mediconnect/api-client';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, StateView } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { cancelVisit, type AppointmentDetail, type CancelBody } from './api';
import { CANCEL_CLOSED, CANCEL_GONE, CANCEL_UNKNOWN, cancellationOutcome, freeCancelText, REASONS, type CancellationPreview } from './copy';

type Reason = (typeof REASONS)[number]['value'];
/** A copy of what was read for this confirmation, so a background reload cannot change it unnoticed. */
type Shown = 'closed' | 'reading' | 'failed' | { preview: CancellationPreview | null };
export type Message = { tone: 'error' | 'success'; text: string };

interface Props {
  visit: AppointmentDetail;
  offline: boolean;
  /** Reads the visit again; resolves to undefined when the read failed. */
  reload: () => Promise<AppointmentDetail | undefined>;
  onMessage: (message: Message | null) => void;
}

export function CancelPanel({ visit, offline, reload, onMessage }: Props) {
  const styles = useThemedStyles(createStyles);
  const [keys] = useState(() => new IntentKeys());
  const [shown, setShown] = useState<Shown>('closed');
  const [reason, setReason] = useState<Reason | null>(null);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  // While the outcome is unknown the reason is locked, so a retry is the same request.
  const [unknown, setUnknown] = useState(false);

  const close = () => {
    setShown('closed');
    setReasonError('');
  };

  const open = async () => {
    setShown('reading');
    const fresh = await reload();
    if (!fresh) return setShown('failed');
    if (fresh.allowed_actions.includes('cancel')) return setShown({ preview: fresh.cancellation_preview ?? null });
    close();
    setUnknown(false);
    onMessage({ tone: 'error', text: CANCEL_GONE });
  };

  const cancel = async () => {
    if (typeof shown === 'string') return;
    if (!reason) return setReasonError('Choose a reason.');
    setReasonError('');
    onMessage(null);
    setBusy(true);
    // Null is a real value: there was nothing to refund when this was read.
    const body: CancelBody = shown.preview ? { reason, expected_refund_eligibility: shown.preview.refund_eligibility } : { reason };
    const intent = `cancel|${visit.id}|${JSON.stringify(body)}`;
    try {
      await cancelVisit(visit.id, body, keys.keyFor(intent));
      keys.settle(intent, false);
      setUnknown(false);
      close();
      onMessage({ tone: 'success', text: 'The visit was cancelled.' });
      await reload();
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      const code = error instanceof WalkInError ? error.reasonCode : null;
      if (error instanceof ApiError && (error.code === 'INVALID_STATE_TRANSITION' || error.status === 422)) setUnknown(false);
      if (code === 'refund_changed') {
        setUnknown(false);
        onMessage({ tone: 'error', text: 'The refund outcome changed, so nothing was cancelled. Check it and confirm again.' });
        await open();
      } else if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') {
        close();
        onMessage({ tone: 'error', text: code === 'patient_cancel_closed' ? CANCEL_CLOSED : CANCEL_GONE });
        await reload();
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        onMessage({ tone: 'error', text: 'The visit was being changed at the same time. Please try again.' });
      } else if (inDoubt(error)) {
        setUnknown(true);
        onMessage({ tone: 'error', text: CANCEL_UNKNOWN });
      } else {
        if (error instanceof ApiError && error.status === 401 && session.mode === 'cookie') void session.signOut('expired');
        onMessage({ tone: 'error', text: userMessage(error) });
      }
    } finally {
      setBusy(false);
    }
  };

  if (shown === 'closed') {
    return (
      <Button
        label="Cancel visit"
        variant="danger"
        disabled={offline}
        onPress={() => {
          onMessage(null);
          void open();
        }}
      />
    );
  }

  const free = typeof shown === 'object' && shown.preview ? freeCancelText(shown.preview) : null;
  return (
    <Card title="Cancel this visit?">
      <Text style={styles.body}>This cannot be undone.</Text>
      {shown === 'reading' ? <StateView state="loading" message="Checking what cancelling would do" /> : null}
      {shown === 'failed' ? <StateView state="error" message="We could not check what cancelling would do, so nothing was cancelled." onRetry={open} /> : null}
      {typeof shown === 'object' && shown.preview ? <Notice tone="warning" message={cancellationOutcome(shown.preview, visit.fee)} /> : null}
      {free ? <Text style={styles.body}>{free}</Text> : null}
      <ChoiceGroup<Reason>
        label="Reason"
        variant="list"
        value={reason}
        onChange={(r) => {
          if (unknown || busy) return;
          setReason(r);
          setReasonError('');
        }}
        options={REASONS}
        error={reasonError || undefined}
      />
      <Button label="Yes, cancel it" variant="danger" loading={busy} disabled={offline || typeof shown === 'string'} onPress={cancel} />
      <Button label="Keep my visit" variant="secondary" disabled={busy} onPress={close} />
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary } });
