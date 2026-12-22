import { ApiError } from '@mediconnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisit, visitKeys, type AppointmentDetail } from '@/features/appointments/api';
import { CancelPanel } from '@/features/appointments/CancelPanel';
import { fee, payerName, placeName, PROPOSAL_CHANGED, PROPOSAL_CLOSED, STATUS_LABELS, when } from '@/features/appointments/copy';
import { CoveragePanel } from '@/features/appointments/CoveragePanel';
import { MovePanel } from '@/features/appointments/MovePanel';
import type { ActionName, Note } from '@/features/appointments/Outcome';
import { ProposalPanel } from '@/features/appointments/ProposalPanel';
import { reservedText } from '@/features/booking/flow';
import { PaymentPanel } from '@/features/payments/PaymentPanel';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { viewingVisit } from '@/lib/pendingLink';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const TITLE = 'Your visit';
const serverNow = (skew = 0) => Date.now() + skew;
// Back to the list already below, not a second copy on top.
const toList = () => router.dismissTo('/appointments');

/** One visit. The route holds the appointment id only; a notification or link opens it as mediconnect://appointments/{id}. */
export default function Visit() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const { refetchInterval } = useRealtimeStatus();
  const { id } = useLocalSearchParams<{ id: string }>();
  const visit = useQuery({ queryKey: visitKeys.one(id), queryFn: () => fetchVisit(id), refetchInterval });
  const [note, setNote] = useState<Note | null>(null);
  // One action at a time: cancel, move, or the answer to one proposal.
  const [active, setActive] = useState<string | null>(null);
  const { refetch } = visit;
  useRefetchOnFocus(refetch);
  const queryClient = useQueryClient();
  // If the session turns out to be expired, this visit is shown again after sign-in.
  useFocusEffect(useCallback(() => viewingVisit(id), [id]));

  const gone = visit.error instanceof ApiError && (visit.error.status === 404 || visit.error.status === 403);
  if (!visit.data || gone) {
    return (
      <Screen title={TITLE}>
        {gone ? (
          <StateView state="empty" message="We could not find that visit." />
        ) : visit.isError ? (
          <StateView state="error" message={userMessage(visit.error)} onRetry={() => refetch()} />
        ) : offline ? (
          <StateView state="error" message="You are offline. Connect to the internet to see this visit." onRetry={() => refetch()} />
        ) : (
          <StateView state="loading" message="Loading your visit" />
        )}
        <Button label="My visits" variant="secondary" onPress={toList} />
      </Screen>
    );
  }

  const v = visit.data;
  // Not refetch(): the query library holds a read while the phone is offline, so a write waiting on it would be sent on
  // reconnect, long after the press. This read fails at once.
  const reload = async (): Promise<AppointmentDetail | undefined> => {
    try {
      await queryClient.cancelQueries({ queryKey: visitKeys.one(id), exact: true });
      const fresh = await fetchVisit(id);
      queryClient.setQueryData(visitKeys.one(id), fresh);
      return fresh;
    } catch {
      // Lets the screen say what failed (or that the visit is gone); nothing waits on this.
      void refetch();
      return undefined;
    }
  };

  // A read can settle an unanswered request, or withdraw the offer being answered.
  const proven = note?.settled?.(v);
  if (note && proven) {
    setNote({ at: note.at, ...proven });
    setActive(null);
  }
  const offer = `proposal:${v.reschedule_proposal?.id}`;
  if (active?.startsWith('proposal:') && active !== offer) {
    setActive(null);
    // The offer was withdrawn, expired or replaced under the open step: say so.
    if (!proven) setNote({ at: 'proposal', tone: 'error', text: v.reschedule_proposal ? PROPOSAL_CHANGED : PROPOSAL_CLOSED });
  }
  const panel = (name: ActionName, key: string = name) => ({
    visit: v,
    offline,
    reload,
    open: active === key,
    blocked: active !== null && active !== key,
    onOpen: (open: boolean) => setActive(open ? key : null),
    note: note?.at === name ? note : null,
    onNote: setNote,
  });

  return (
    <Screen title={TITLE} subtitle={`Reference ${v.reference_code}`}>
      {offline ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {visit.isError && !offline ? (
        <>
          <Notice tone="warning" message="We could not update this visit. This may be out of date." />
          <Button label="Update now" variant="secondary" onPress={() => refetch()} />
        </>
      ) : null}
      {v.status === 'PENDING_PAYMENT' ? (
        <Notice tone="warning" message={`This visit is not confirmed until it is paid.${reservedText(v.hold_expires_at, v.hold_expires_at ? when(v.hold_expires_at) : '', serverNow(v.skew))} Pay below, or contact the clinic.`} />
      ) : null}
      {v.needs_rescheduling ? (
        <Notice tone="warning" message={`The clinic changed its schedule and this visit needs a new time. ${v.reschedule_proposal ? 'See the proposed time below.' : v.allowed_actions.includes('reschedule') ? 'Move it below, or contact the clinic.' : 'Contact the clinic.'}`} />
      ) : null}
      <ProposalPanel key={v.reschedule_proposal?.id ?? 'none'} {...panel('proposal', offer)} />
      <Card title="Details">
        <Fact label="Status" value={STATUS_LABELS[v.status]} />
        {v.status === 'CANCELLED' && v.cancelled_by_party ? <Fact label="Cancelled by" value={{ PATIENT: 'The patient or a guardian', DOCTOR: 'The doctor', CLINIC: 'The clinic', SYSTEM: 'MediConnect' }[v.cancelled_by_party]} /> : null}
        <Fact label="When" value={when(v.starts_at)} />
        <Fact label="Doctor" value={v.doctor.display_name} />
        <Fact label="Where" value={placeName(v.location)} />
        <Fact label="Service" value={v.service.name} />
        <Fact label="Patient" value={`${v.patient.first_name} ${v.patient.last_name}`} />
        <Fact label="Payment" value={payerName(v)} />
        <Fact label="Fee" value={fee(v.fee)} />
      </Card>
      {v.payer_type === 'SELF_PAY' && v.fee.amount > 0 ? <PaymentPanel key={v.id} visit={v} offline={offline} reload={reload} blocked={active !== null} /> : null}
      {v.checked_in_at ? (
        <Card title="Check-in">
          <Text style={styles.body}>{`Checked in on ${when(v.checked_in_at)}.`}</Text>
        </Card>
      ) : v.status === 'CONFIRMED' ? (
        <Card title="Check-in">
          <Text style={styles.body}>{`At the clinic, give the reference ${v.reference_code} at the desk.`}</Text>
        </Card>
      ) : null}
      {v.coverage ? <CoveragePanel key={`${v.coverage.id}:${v.starts_at}`} visit={v} coverage={v.coverage} offline={offline} onChanged={reload} /> : null}
      <MovePanel {...panel('move')} />
      <CancelPanel {...panel('cancel')} />
      <Button label="My visits" variant="secondary" onPress={toList} />
      {/* Opened from a link or a closed app there is nothing behind this screen. */}
      {router.canGoBack() ? null : <Button label="Home" variant="secondary" onPress={() => router.dismissTo('/')} />}
    </Screen>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.body}>{value}</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
