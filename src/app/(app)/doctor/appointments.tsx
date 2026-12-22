import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchDoctorAppointments, visitKeys } from '@/features/appointments/api';
import { placeName, STATUS_LABELS } from '@/features/appointments/copy';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { formatManilaTime, manilaInstant } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400 * 1000).toISOString().slice(0, 10);
const dayTitle = (day: string) => formatManilaDate(`${day}T00:00:00+08:00`);

/** The doctor's appointments, a week at a time (read only). Names and times only; nothing is stored on the device. */
export default function DoctorAppointments() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const { refetchInterval } = useRealtimeStatus();
  const [today] = useState(() => manilaToday());
  const [week, setWeek] = useState(0);
  const from = addDays(today, week * 7);
  const list = useInfiniteQuery({
    queryKey: visitKeys.doctor(from),
    queryFn: ({ pageParam }) => fetchDoctorAppointments(manilaInstant(from, '00:00'), manilaInstant(addDays(from, 7), '00:00'), pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchInterval,
  });
  useRefetchOnFocus(list.refetch);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const days = [...new Set(items.map((a) => manilaToday(new Date(a.starts_at))))];

  return (
    <Screen title="My appointments" subtitle={`${dayTitle(from)} to ${dayTitle(addDays(from, 6))} (Philippine time)`}>
      <View style={styles.row}>
        <Button label="Earlier week" variant="secondary" onPress={() => setWeek(week - 1)} />
        {week === 0 ? null : <Button label="This week" variant="secondary" onPress={() => setWeek(0)} />}
        <Button label="Later week" variant="secondary" onPress={() => setWeek(week + 1)} />
      </View>
      {offline && list.data ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!list.data && !list.isError ? (
        offline ? <StateView state="error" message="You are offline. Connect to the internet to see your appointments." onRetry={() => list.refetch()} /> : <StateView state="loading" message="Loading appointments" />
      ) : null}
      {list.isError ? <StateView state="error" message={userMessage(list.error)} onRetry={() => (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())} /> : null}
      {list.data && items.length === 0 ? <StateView state="empty" message="No appointments in these seven days." /> : null}
      {days.map((day) => (
        <Card key={day} title={dayTitle(day)}>
          {items
            .filter((a) => manilaToday(new Date(a.starts_at)) === day)
            .map((a) => (
              <View key={a.id} style={styles.item} accessible>
                <Text style={styles.time}>{`${formatManilaTime(a.starts_at)} – ${formatManilaTime(a.ends_at)}`}</Text>
                <Text style={styles.body}>{`${a.patient.first_name} ${a.patient.last_name} · ${a.service.name}`}</Text>
                <Text style={styles.meta}>{`${placeName(a.location)} · ${STATUS_LABELS[a.status]}`}</Text>
                <Text style={styles.meta}>{`Reference ${a.reference_code}${a.needs_rescheduling ? ' · needs a new time' : ''}`}</Text>
              </View>
            ))}
        </Card>
      ))}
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
