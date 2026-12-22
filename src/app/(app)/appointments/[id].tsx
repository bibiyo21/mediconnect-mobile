import { ApiError } from '@mediconnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisit, visitKeys, type AppointmentDetail } from '@/features/appointments/api';
import { CancelPanel } from '@/features/appointments/CancelPanel';
import { fee, payerName, placeName, STATUS_LABELS, when } from '@/features/appointments/copy';
import { CoveragePanel } from '@/features/appointments/CoveragePanel';
import type { ActionName, Note } from '@/features/appointments/Outcome';
import { reservedText } from '@/features/booking/flow';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const TITLE = 'Your visit';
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
  const [active, setActive] = useState<ActionName | null>(null);
  const { refetch } = visit;
  useRefetchOnFocus(refetch);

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
  const reload = async (): Promise<AppointmentDetail | undefined> => {
    const result = await refetch();
    return result.isError ? undefined : result.data;
  };

  // A read can settle an unanswered request.
  const proven = note?.settled?.(v);
  if (note && proven) {
    setNote({ at: note.at, ...proven });
    setActive(null);
  }
  const panel = (name: ActionName) => ({
    visit: v,
    offline,
    reload,
    open: active === name,
    blocked: active !== null && active !== name,
    onOpen: (open: boolean) => setActive(open ? name : null),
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
        <Notice tone="warning" message={`This visit is not confirmed until it is paid. This app cannot take payment yet.${reservedText(v.hold_expires_at, v.hold_expires_at ? when(v.hold_expires_at) : '')} Pay on the MediConnect website (online payment may not work yet), or contact the clinic.`} />
      ) : null}
      {v.reschedule_proposal ? (
        <Notice tone="warning" message={`A new time was proposed: ${when(v.reschedule_proposal.starts_at)}. This visit has not moved. Answer on the MediConnect website by ${when(v.reschedule_proposal.expires_at)}, or contact the clinic.`} />
      ) : null}
      {v.needs_rescheduling && !v.reschedule_proposal ? <Notice tone="warning" message="The clinic changed its schedule and this visit needs a new time. Moving is not available in this app yet. Use the MediConnect website or contact the clinic." /> : null}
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
      <CancelPanel {...panel('cancel')} />
      <Button label="My visits" variant="secondary" onPress={toList} />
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
