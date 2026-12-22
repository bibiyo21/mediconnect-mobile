/** The clinic's answer about HMO coverage, and the patient's consent to pay when it failed. The visit is never cancelled by it. */
import { ApiError } from '@mediconnect/api-client';
import { useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text } from 'react-native';
import { Button, Card, Checkbox, Notice } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { IntentKeys } from '@/features/walkins/idempotency';
import { WalkInError } from '@/features/walkins/api';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { consentSelfPay, type AppointmentDetail } from './api';
import { CONSENT_REFUSALS, CONSENT_UNKNOWN, COVERAGE_TEXT, fee, isLive, nextSteps, offersSelfPay, type Coverage } from './copy';

interface Props {
  visit: AppointmentDetail;
  coverage: Coverage;
  offline: boolean;
  onChanged: () => Promise<unknown>;
}

export function CoveragePanel({ visit, coverage, offline, onChanged }: Props) {
  const styles = useThemedStyles(createStyles);
  const [keys] = useState(() => new IntentKeys());
  // The amount the box was ticked for: a changed fee unticks it.
  const [agreedTo, setAgreedTo] = useState<number | null>(null);
  const [boxError, setBoxError] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const words = COVERAGE_TEXT[coverage.status];
  const amount = visit.fee.amount;
  const canPay = offersSelfPay(coverage, visit.status, amount);
  const agreement = coverage.self_pay_consented ? `You agreed to pay ${fee(visit.fee)} yourself.` : null;
  const over = ['CANCELLED', 'EXPIRED', 'NO_SHOW'].includes(visit.status);

  const consent = async () => {
    if (agreedTo !== amount) return setBoxError('Tick the box to agree.');
    const intent = `consent|${coverage.id}|${amount}`;
    setBoxError('');
    setMessage(null);
    setBusy(true);
    try {
      await consentSelfPay(coverage.id, amount, keys.keyFor(intent));
      keys.settle(intent, false);
      setAgreedTo(null);
      await onChanged();
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      if (error instanceof ApiError && error.status === 401 && session.mode === 'cookie') void session.signOut('expired');
      const refusal = error instanceof WalkInError && error.reasonCode ? CONSENT_REFUSALS[error.reasonCode] : undefined;
      const text = inDoubt(error) ? CONSENT_UNKNOWN : refusal ?? userMessage(error);
      setMessage(text);
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
      if (error instanceof ApiError && error.status === 409) {
        // "Still busy" keeps the tick, so the next press sends the same request.
        if (!keepsKey(error)) setAgreedTo(null);
        await onChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={`HMO coverage: ${words.label}`}>
      {over ? (
        <Text style={styles.body}>This visit is not booked any more. Contact the clinic about anything still open.</Text>
      ) : visit.status === 'COMPLETED' ? (
        <Text style={styles.body}>This visit is over. {agreement ?? 'Contact the clinic about anything still open.'}</Text>
      ) : agreement ? (
        <Notice tone="success" message={`${agreement} Your visit is still booked. Pay at the clinic.`} />
      ) : (
        <>
          <Text style={styles.body}>{words.text}{isLive(visit.status) ? nextSteps(coverage, canPay, visit.allowed_actions.includes('cancel')) : ''}</Text>
          {coverage.blocking_reason && isLive(visit.status) ? (
            <Notice tone="warning" message={`Your HMO coverage cannot be confirmed for this visit as it stands. ${coverage.blocking_reason.message} Contact the clinic before your visit.`} />
          ) : null}
          {coverage.loa_required && (coverage.status === 'PENDING' || coverage.status === 'VERIFIED') ? <Text style={styles.body}>Your HMO needs an approval letter (LOA) for this visit. Ask the clinic about it.</Text> : null}
        </>
      )}
      {canPay ? (
        <>
          <Checkbox
            checked={agreedTo === amount}
            onChange={(v) => {
              setAgreedTo(v ? amount : null);
              setBoxError('');
            }}
            label={`I agree to pay ${fee(visit.fee)} myself at the clinic.`}
            accessibilityLabel={`I agree to pay ${fee(visit.fee)} myself at the clinic.`}
            error={boxError || undefined}
          />
          <Text style={styles.meta}>Nothing is charged now.</Text>
        </>
      ) : null}
      {/* Beside the button that was pressed. */}
      {message && !coverage.self_pay_consented ? <Notice tone="error" message={message} /> : null}
      {canPay ? <Button label="Pay the fee myself" loading={busy} disabled={offline} onPress={consent} /> : null}
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, meta: { ...typography.small, color: c.textMuted } });
