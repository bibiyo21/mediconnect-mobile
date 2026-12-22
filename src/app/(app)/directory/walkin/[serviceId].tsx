import { ApiError } from '@mediconnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Checkbox, Notice, Screen, StateView, TextField } from '@/components/ui';
import { cardBlocked } from '@/features/booking/flow';
import { cardLabel, fetchCards } from '@/features/hmo/api';
import { CARDS_KEY } from '@/features/hmo/useCardData';
import { fetchDependents, fetchMyProfile } from '@/features/patients/api';
import { useOffline } from '@/features/presence/hooks';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { IntentKeys } from '@/features/walkins/idempotency';
import { submitJoin } from '@/features/walkins/joinFlow';
import { myWalkinKeys } from '@/features/walkins/keys';
import { CARDS_FAILED, FEE_NOTE, HMO_NOTE, SAVED_CARD_NOTE, TYPE_NAME_INSTEAD, joinOutcome, LATE_RISK_LABEL, previewRefusalText, previewWaitLines, PRIVACY_NOTE, type JoinOutcome } from '@/features/walkins/patientCopy';
import { useJoinPreview } from '@/features/walkins/patientHooks';
import { joinQueue } from '@/features/walkins/patientApi';
import { centavosToPesos } from '@/lib/money';
import { userMessage } from '@/lib/errors';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

type Payer = 'SELF_PAY' | 'HMO';

/** Join a doctor's walk-in queue: who is joining, how they will pay, then the queue number. Nothing is charged here. */
export default function JoinWalkIn() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const offline = useOffline();
  const { serviceId } = useLocalSearchParams<{ serviceId: string }>();
  const preview = useJoinPreview(serviceId);
  const profile = useQuery({ queryKey: ['patient-profile'], queryFn: fetchMyProfile });
  const dependents = useQuery({ queryKey: ['dependents'], queryFn: fetchDependents });
  const [keys] = useState(() => new IntentKeys());

  const [who, setWho] = useState<string | null>(null);
  const [payer, setPayer] = useState<Payer | null>('SELF_PAY');
  const [hmoName, setHmoName] = useState('');
  const [card, setCard] = useState('');
  const [ack, setAck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<JoinOutcome | null>(null);
  const [tried, setTried] = useState(false);

  // Read only once HMO is chosen. A failed or slow read never holds up the join: the name can be typed.
  const cards = useQuery({ queryKey: CARDS_KEY, queryFn: fetchCards, enabled: payer === 'HMO' });
  const { refetch: refetchPreview } = preview;
  useRefetchOnFocus(refetchPreview);

  const people = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    if (profile.data) list.push({ value: profile.data.id, label: `Me (${profile.data.first_name} ${profile.data.last_name})` });
    for (const d of dependents.data ?? []) list.push({ value: d.id, label: `${d.first_name} ${d.last_name}` });
    return list;
  }, [profile.data, dependents.data]);
  const chosen = who && people.some((p) => p.value === who) ? who : people[0]?.value ?? null;

  const title = 'Join walk-in queue';
  const loading = preview.isPending || profile.isPending || dependents.isPending;
  if (loading) return <Screen title={title}><StateView state="loading" message="Checking the queue" /></Screen>;
  // A failed background refresh keeps the form: only a preview that never loaded is an error screen.
  if (!preview.data) {
    return (
      <Screen title={title}>
        <StateView state="error" message={preview.error instanceof ApiError && [403, 404, 422].includes(preview.error.status) ? 'This doctor has no walk-in queue here.' : userMessage(preview.error)} onRetry={() => preview.refetch()} />
        <Button label="Back to doctor" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (profile.isError || dependents.isError) {
    return <Screen title={title}><StateView state="error" message={userMessage(profile.error ?? dependents.error)} onRetry={() => { void profile.refetch(); void dependents.refetch(); }} /></Screen>;
  }
  const p = preview.data;

  // A refusal is a screen: nothing on this form could change it.
  if (!p.accepts_remote_registration) {
    return <Blocked title="You cannot join right now" message={previewRefusalText(p)} where={p} />;
  }
  if (outcome?.kind === 'screen') {
    return <Blocked title={outcome.title} message={outcome.message} where={p} entryId={outcome.entryId} />;
  }

  const fee = p.fee;
  const feeText = fee && fee.currency === 'PHP' ? (fee.amount === 0 ? 'The listed fee is free.' : `Listed fee: ₱${centavosToPesos(fee.amount)}.`) : null;
  const mine = (cards.data ?? []).filter((c) => c.patient_profile_id === chosen);
  const usable = mine.filter((c) => !cardBlocked(c, p.local_date));
  const blocked = mine.filter((c) => cardBlocked(c, p.local_date));
  // Another patient, or a card that became unusable, leaves nothing chosen.
  const cardId = payer === 'HMO' && usable.some((c) => c.id === card) ? card : '';
  const hmoError = payer === 'HMO' && !cardId && tried && hmoName.trim().length < 2 ? 'Enter the HMO name as printed on your card (at least 2 letters).' : undefined;
  const needsAck = p.requires_late_risk_acknowledgement || outcome?.kind === 'late_risk';
  const ackError = needsAck && tried && !ack ? 'Tick this box to join.' : undefined;

  // What was typed or picked belongs to one person: it is never carried to the next.
  const choosePerson = (next: string) => {
    if (next === chosen) return;
    setWho(next);
    setHmoName('');
    setCard('');
    setOutcome(null);
    setTried(false);
  };

  const submit = async () => {
    setTried(true);
    setOutcome(null);
    if (!chosen || !payer) return;
    if (payer === 'HMO' && !cardId && hmoName.trim().length < 2) return;
    if (needsAck && !ack) return;
    setSubmitting(true);
    const result = await submitJoin(keys, { doctorServiceId: p.doctor_service_id, patientProfileId: chosen, payerType: payer, hmoCardName: hmoName, hmoMembershipId: cardId || undefined, acknowledgeLateRisk: ack }, joinQueue);
    setSubmitting(false);
    if (result.ok) {
      queryClient.setQueryData(myWalkinKeys.entry(result.entry.id), result.entry);
      void queryClient.invalidateQueries({ queryKey: [...myWalkinKeys.mine] });
      router.replace({ pathname: '/walkin/[id]', params: { id: result.entry.id } });
      return;
    }
    const next = joinOutcome(result.error);
    setOutcome(next);
    if (next.kind === 'card_refused') {
      setCard('');
      void cards.refetch();
      return;
    }
    // The server's view changed under us (late-risk, full, closed): read the preview again.
    if (next.kind !== 'message') void refetchPreview();
  };

  return (
    <Screen title={title} subtitle={[p.doctor_name, p.service_name].filter(Boolean).join(' · ') || undefined}>
      <Card title={p.location_name}>
        <Text style={styles.body}>You get a queue number, not an appointment. Where you are in line can change.</Text>
        {previewWaitLines(p.estimate).map((line) => (
          <Text key={line} style={line.startsWith('This is an estimate') || line.startsWith('You may not') ? styles.meta : styles.body}>{line}</Text>
        ))}
      </Card>
      <Card title="Who is joining?">
        <ChoiceGroup<string> label="Patient" variant="list" value={chosen} onChange={choosePerson} options={people} />
      </Card>
      <Card title="Payment at the clinic">
        <Text style={styles.body}>{feeText ?? 'The clinic will tell you the fee.'}</Text>
        <Text style={styles.meta}>{FEE_NOTE}</Text>
        <ChoiceGroup<Payer>
          label="How will you pay?"
          variant="list"
          value={payer}
          onChange={setPayer}
          options={[
            { value: 'SELF_PAY', label: 'I will pay myself' },
            { value: 'HMO', label: 'I have an HMO', description: HMO_NOTE },
          ]}
        />
        {payer === 'HMO' && cards.isPending && cards.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading your HMO cards" /> : null}
        {payer === 'HMO' && cards.isError && !cards.data ? (
          <>
            <Notice tone="warning" message={CARDS_FAILED} />
            <Button label="Load my cards again" variant="secondary" onPress={() => cards.refetch()} />
          </>
        ) : null}
        {payer === 'HMO' && usable.length > 0 ? (
          <ChoiceGroup<string>
            label="Saved HMO card"
            variant="list"
            value={cardId}
            onChange={setCard}
            options={[...usable.map((c) => ({ value: c.id, label: cardLabel(c) })), { value: '', label: TYPE_NAME_INSTEAD }]}
          />
        ) : null}
        {payer === 'HMO'
          ? blocked.map((c) => (
              <Text key={c.id} style={styles.meta}>{cardLabel(c)} cannot be used: {cardBlocked(c, p.local_date)}.</Text>
            ))
          : null}
        {cardId ? <Text style={styles.meta}>{SAVED_CARD_NOTE}</Text> : null}
        {payer === 'HMO' && !cardId ? (
          <TextField label="HMO name on your card" value={hmoName} onChangeText={setHmoName} error={hmoError} maxLength={120} autoCapitalize="words" hint="Just the name. Do not type your card or member number." />
        ) : null}
      </Card>
      {needsAck ? (
        <View style={styles.gap}>
          <Notice tone="warning" message="The wait may run past the clinic's closing time." />
          <Checkbox checked={ack} onChange={setAck} label={LATE_RISK_LABEL} accessibilityLabel={LATE_RISK_LABEL} error={ackError} />
        </View>
      ) : null}
      <Text style={styles.meta}>{PRIVACY_NOTE}</Text>
      {offline ? <Notice tone="warning" message="You are offline. Connect to join the queue." /> : null}
      {outcome?.kind === 'message' || outcome?.kind === 'card_refused' ? <Notice tone="error" message={outcome.message} /> : null}
      <Button label="Join queue" onPress={submit} loading={submitting} disabled={offline || !chosen} />
    </Screen>
  );
}

/** A queue that is closed, full or not open to the app is an answer, not an error: say it plainly and offer the way back. */
function Blocked({ title, message, where, entryId }: { title: string; message: string; where: { location_name: string; doctor_name: string | null }; entryId?: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Screen title={title} subtitle={[where.doctor_name, where.location_name].filter(Boolean).join(' · ') || undefined}>
      <Notice tone="info" message={message} />
      <Text style={styles.meta}>Nothing was charged.</Text>
      {entryId ? <Button label="View your place" onPress={() => router.replace({ pathname: '/walkin/[id]', params: { id: entryId } })} /> : null}
      <Button label="Back to doctor" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    gap: { gap: space[2] },
  });
