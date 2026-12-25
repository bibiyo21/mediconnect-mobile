import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisits, visitKeys, type VisitPageParam, type VisitView } from '@/features/appointments/api';
import { placeName, statusLabel, when } from '@/features/appointments/copy';
import { moneyLines, stateText, waivedText } from '@/features/appointments/money';
import { useNow } from '@/features/appointments/useNow';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';

/** The patient's visits, own and dependents'. */
export default function Visits() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const refetchInterval = useScreenInterval(useRealtimeStatus().refetchInterval);
  const [view, setView] = useState<VisitView>('upcoming');
  const visits = useInfiniteQuery({
    queryKey: visitKeys.list(view),
    queryFn: ({ pageParam }) => fetchVisits(view, pageParam),
    initialPageParam: null as VisitPageParam,
    getNextPageParam: (page) => page.next,
    refetchInterval,
  });
  useRefetchOnFocus(visits.refetch);
  const items = visits.data?.pages.flatMap((p) => p.items) ?? [];
  const now = useNow(items.map((v) => v.confirm_by), visits.data?.pages.at(-1)?.skew);

  return (
    <Screen title="My visits" subtitle="Yours and your family members’.">
      <ChoiceGroup<VisitView> label="Show" value={view} onChange={setView} options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }]} />
      {offline && visits.data ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!visits.data && !visits.isError ? (
        offline ? <StateView state="error" message="You are offline. Connect to the internet to see your visits." onRetry={() => visits.refetch()} /> : <StateView state="loading" message="Loading your visits" />
      ) : null}
      {visits.isError ? <StateView state="error" message={userMessage(visits.error)} onRetry={() => (visits.isFetchNextPageError ? visits.fetchNextPage() : visits.refetch())} /> : null}
      {visits.data && items.length === 0 ? (
        <>
          <StateView state="empty" message={view === 'upcoming' ? 'You have no upcoming visits.' : 'You have no past visits.'} />
          <Button label="Find a doctor" variant="secondary" onPress={() => router.push('/search')} />
        </>
      ) : null}
      {items.map((v) => (
        <Card key={v.id} title={when(v.starts_at)}>
          <Text style={styles.label}>{statusLabel(v)}</Text>
          {v.has_open_reschedule_proposal ? <Notice tone="warning" message="A new time was proposed. This visit has not moved. Open it to answer." /> : null}
          <Text style={styles.body}>{`${v.doctor.display_name} · ${v.service.name}`}</Text>
          <Text style={styles.body}>{placeName(v.location)}</Text>
          {stateText(v, now) ? <Text style={styles.body}>{stateText(v, now)}</Text> : null}
          {waivedText(v) ? <Text style={styles.body}>{waivedText(v)}</Text> : null}
          {moneyLines(v).map((line) => <Text key={line.label} style={styles.body}>{`${line.label}: ${line.value}`}</Text>)}
          <Text style={styles.meta}>{`For ${v.patient.first_name} ${v.patient.last_name} · Reference ${v.reference_code}`}</Text>
          <Button label="View visit" accessibilityLabel={`View visit ${v.reference_code}`} variant="secondary" onPress={() => router.push({ pathname: '/appointments/[id]', params: { id: v.id } })} />
        </Card>
      ))}
      {visits.hasNextPage && !visits.isError ? <Button label="Show more" variant="secondary" loading={visits.isFetchingNextPage} disabled={offline} onPress={() => visits.fetchNextPage()} /> : null}
      {/* Opened from a link there may be nothing behind this screen. */}
      <Button label="Home" variant="secondary" onPress={() => router.dismissTo('/')} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    label: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
