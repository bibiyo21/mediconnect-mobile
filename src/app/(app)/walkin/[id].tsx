import { ApiError } from '@mediconnect/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { keepsKey } from '@/features/booking/flow';
import { IntentKeys } from '@/features/walkins/idempotency';
import { myWalkinKeys } from '@/features/walkins/keys';
import { ALERTS_NOTE, cancelErrorMessage, FEE_NOTE, STATUS_BODY, STATUS_HEADLINE, TURN_BANNER, TURN_BODY, waitLines, walkinCoverageText } from '@/features/walkins/patientCopy';
import { useMyEntry } from '@/features/walkins/patientHooks';
import { CANCELLABLE_STATUSES, cancelMyEntry, LIVE_STATUSES, type MyEntry } from '@/features/walkins/patientApi';
import { userMessage } from '@/lib/errors';
import { centavosToPesos } from '@/lib/money';
import { radius, size, space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const IN_LINE: readonly MyEntry['status'][] = ['REGISTERED', 'WAITING', 'SKIPPED'];

/** The patient's own place in a walk-in queue: number, place in line, a labelled estimate, status in plain words, and cancel. */
export default function WalkInEntry() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const entry = useMyEntry(id);
  const { live } = useRealtimeStatus();
  const offline = useOffline();
  const [keys] = useState(() => new IntentKeys());
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { refetch } = entry;
  useRefetchOnFocus(refetch);

  const title = 'Your walk-in place';
  if (entry.isPending) return <Screen title={title}><StateView state="loading" message="Loading your place" /></Screen>;
  if (entry.isError) {
    const gone = entry.error instanceof ApiError && (entry.error.status === 404 || entry.error.status === 403);
    return (
      <Screen title={title}>
        <StateView state={gone ? 'empty' : 'error'} message={gone ? 'We cannot find this place in a queue. It may have ended.' : userMessage(entry.error)} onRetry={gone ? undefined : () => refetch()} />
        <Button label="Go to home" variant="secondary" onPress={() => router.replace('/')} />
      </Screen>
    );
  }
  const e = entry.data;
  const status = e.status;
  const lines = IN_LINE.includes(status) ? waitLines(e.estimate) : [];
  const canCancel = CANCELLABLE_STATUSES.includes(status);
  const fee = e.fee && e.fee.currency === 'PHP' ? `Listed fee: ₱${centavosToPesos(e.fee.amount)}` : null;

  const cancel = async () => {
    const intent = `cancel:${e.id}`;
    const key = keys.keyFor(intent);
    setCancelling(true);
    setMessage(null);
    try {
      const next = await cancelMyEntry(e.id, key);
      keys.settle(intent, false);
      queryClient.setQueryData(myWalkinKeys.entry(e.id), next);
      void queryClient.invalidateQueries({ queryKey: [...myWalkinKeys.mine] });
      setConfirming(false);
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      setMessage(cancelErrorMessage(error));
      if (error instanceof ApiError) void refetch();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Screen title={title} subtitle={[e.doctor_name, e.location_name].filter(Boolean).join(' · ') || undefined}>
      {status === 'CALLED' ? (
        <View style={styles.turn} role="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.turnTitle}>{TURN_BANNER}</Text>
          <Text style={styles.turnBody}>{TURN_BODY}</Text>
        </View>
      ) : null}
      {offline ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!live && !offline && LIVE_STATUSES.includes(status) ? <Notice tone="info" message="Updates may be up to 30 seconds late." /> : null}
      <Card title={`Queue number ${e.label}`}>
        {/* When called, the banner above already says it: do not repeat it. */}
        {status !== 'CALLED' ? (
          <>
            <Text style={styles.headline} accessibilityLiveRegion="polite">{STATUS_HEADLINE[status]}</Text>
            <Text style={styles.body}>{STATUS_BODY[status]}</Text>
          </>
        ) : null}
        {lines.length && e.estimate ? <Text style={styles.body}>{`Place in line: ${e.estimate.position}`}</Text> : null}
        {lines.map((line) => (
          <Text key={line} style={line === lines[0] ? styles.body : styles.meta}>{line}</Text>
        ))}
        <Text style={styles.meta}>{[e.service_name, e.payer_type !== 'HMO' ? 'I will pay myself' : e.coverage ? [e.coverage.hmo_name, 'HMO card'].filter(Boolean).join(' ') : 'HMO (as you told us, not confirmed)'].filter(Boolean).join(' · ')}</Text>
        {e.coverage ? <Text style={styles.body}>{walkinCoverageText(status, e.coverage.status)}</Text> : null}
        {fee ? <Text style={styles.meta}>{fee}. {FEE_NOTE}</Text> : null}
      </Card>
      {IN_LINE.includes(status) || status === 'CALLED' ? <Text style={styles.meta}>This is a place in line, not an appointment. {ALERTS_NOTE}</Text> : null}
      {message ? <Notice tone="error" message={message} /> : null}
      {canCancel && !confirming ? <Button label="Leave the queue" variant="danger" onPress={() => setConfirming(true)} disabled={offline} /> : null}
      {canCancel && confirming ? (
        <Card title="Leave the queue?">
          <Text style={styles.body}>You will lose your place. You can join again later, but you may get a later number.</Text>
          <Button label="Yes, leave the queue" variant="danger" onPress={cancel} loading={cancelling} disabled={offline} />
          <Button label="Keep my place" variant="secondary" onPress={() => setConfirming(false)} disabled={cancelling} />
        </Card>
      ) : null}
      <Button label="Go to home" variant="secondary" onPress={() => router.replace('/')} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    headline: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    turn: { backgroundColor: c.successSoft, borderColor: c.success, borderWidth: size.focusRingWidth, borderRadius: radius.md, padding: space[4], gap: space[1] },
    turnTitle: { ...typography.heading, color: c.success },
    turnBody: { ...typography.body, color: c.textPrimary },
  });
