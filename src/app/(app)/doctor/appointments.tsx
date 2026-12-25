import { useInfiniteQuery } from '@tanstack/react-query';
import { ApiError } from '@mediconnect/api-client';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchDoctorAppointments, visitKeys, type Appointment } from '@/features/appointments/api';
import { placeName, STATUS_LABELS } from '@/features/appointments/copy';
import { moneyLines } from '@/features/appointments/money';
import { WaitingRequests } from '@/features/appointments/WaitingRequests';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { formatManilaTime, manilaInstant } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400 * 1000).toISOString().slice(0, 10);
const dayTitle = (day: string) => formatManilaDate(`${day}T00:00:00+08:00`);

/** The doctor's appointments, a week at a time, and the requests that wait for an answer. Names and times only; nothing is stored on the device. */
export default function DoctorAppointments() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const { refetchInterval } = useRealtimeStatus();
  const polling = useScreenInterval(refetchInterval || 60_000);
  // Left open past midnight, "This week" still starts today.
  const [today, setToday] = useState(() => manilaToday());
  useEffect(() => {
    const timer = setInterval(() => setToday(manilaToday()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [week, setWeek] = useState(0);
  const from = addDays(today, week * 7);
  const list = useInfiniteQuery({
    queryKey: visitKeys.doctor(from),
    queryFn: ({ pageParam }) => fetchDoctorAppointments(manilaInstant(from, '00:00'), manilaInstant(addDays(from, 7), '00:00'), pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    // Live notices do not cover check-in, completed or no-show, so this screen also reads once a minute.
    refetchInterval: polling,
  });
  useRefetchOnFocus(list.refetch);
  // Refused now: the names read earlier are no longer this person's to see.
  const refused = list.error instanceof ApiError && list.error.status === 403;
  // An expired hold was never a visit, and its time may be someone else's by now.
  const items = refused ? [] : (list.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.status !== 'EXPIRED');
  const booked = items.filter((a) => a.status !== 'CANCELLED');
  const cancelled = items.filter((a) => a.status === 'CANCELLED');
  const dayOf = (a: Appointment) => manilaToday(new Date(a.starts_at));
  const days = [...new Set(booked.map(dayOf))];
  const row = (a: Appointment, when: string) => (
    <View key={a.id} style={styles.item} accessible>
      <Text style={styles.time}>{when}</Text>
      <Text style={styles.body}>{`${a.patient.first_name} ${a.patient.last_name} · ${a.service.name}`}</Text>
      <Text style={styles.meta}>{`${placeName(a.location)} · ${STATUS_LABELS[a.status]}`}</Text>
      {moneyLines(a).map((line) => <Text key={line.label} style={styles.meta}>{`${line.label}: ${line.value}`}</Text>)}
      <Text style={styles.meta}>{`Reference ${a.reference_code}${a.needs_rescheduling && a.status !== 'CANCELLED' ? ' · needs a new time' : ''}`}</Text>
    </View>
  );
  const times = (a: Appointment) => `${formatManilaTime(a.starts_at)} – ${formatManilaTime(a.ends_at)}`;

  return (
    <Screen title="My appointments" subtitle={`${dayTitle(from)} to ${dayTitle(addDays(from, 6))} (Philippine time)`}>
      <View style={styles.row}>
        <Button label="Earlier week" variant="secondary" onPress={() => setWeek(week - 1)} />
        {week === 0 ? null : <Button label="This week" variant="secondary" onPress={() => setWeek(0)} />}
        <Button label="Later week" variant="secondary" onPress={() => setWeek(week + 1)} />
      </View>
      <WaitingRequests />
      {offline && list.data ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!list.data && !list.isError ? (
        offline ? <StateView state="error" message="You are offline. Connect to the internet to see your appointments." onRetry={() => list.refetch()} /> : <StateView state="loading" message="Loading appointments" />
      ) : null}
      {list.isError ? <StateView state="error" message={userMessage(list.error)} onRetry={() => (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())} /> : null}
      {list.data && !refused && !list.hasNextPage && items.length === 0 ? <StateView state="empty" message="No appointments in these seven days." /> : null}
      {days.map((day) => (
        <Card key={day} title={dayTitle(day)}>
          {booked.filter((a) => dayOf(a) === day).map((a) => row(a, times(a)))}
        </Card>
      ))}
      {cancelled.length ? <Card title="Cancelled">{cancelled.map((a) => row(a, `${dayTitle(dayOf(a))}, ${times(a)}`))}</Card> : null}
      {list.hasNextPage && !list.isError ? <Button label="Show more" variant="secondary" loading={list.isFetchingNextPage} disabled={offline} onPress={() => list.fetchNextPage()} /> : null}
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
    item: { gap: space[1], paddingVertical: space[2] },
    time: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
