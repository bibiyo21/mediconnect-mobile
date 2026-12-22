import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { when } from '@/features/appointments/copy';
import { fetchMe } from '@/features/auth/api';
import { fetchNotifications, markAllRead, markRead, notificationKeys, type Notification } from '@/features/notifications/api';
import { openTarget } from '@/features/notifications/open';
import { notificationTarget } from '@/features/notifications/target';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/** The signed-in user's notifications, newest first. New ones arrive with the NotificationCreated hint. */
export default function Notifications() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const offline = useOffline();
  const { refetchInterval } = useRealtimeStatus();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const list = useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam }) => fetchNotifications(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    refetchInterval,
  });
  useRefetchOnFocus(list.refetch);
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationKeys.all });
  const one = useMutation({ mutationFn: markRead, onSuccess: refresh });
  const all = useMutation({ mutationFn: markAllRead, onSuccess: refresh });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = list.data?.pages[0]?.unread ?? 0;
  const failed = one.error ?? all.error;

  function open(n: Notification) {
    const target = notificationTarget(n);
    if (!target) return;
    // Left unread if this fails; the screen is opened either way.
    if (!n.read_at && !offline) one.mutate(n.id);
    void openTarget(target, me.data?.roles.includes('DOCTOR') ?? false);
  }

  return (
    <Screen title="Notifications">
      {offline && list.data ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!list.data && !list.isError ? (
        offline ? (
          <StateView state="error" message="You are offline. Connect to the internet to see your notifications." onRetry={() => list.refetch()} />
        ) : (
          <StateView state="loading" message="Loading your notifications" />
        )
      ) : null}
      {list.isError ? <StateView state="error" message={userMessage(list.error)} onRetry={() => (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())} /> : null}
      {list.data && items.length === 0 ? <StateView state="empty" message="You have no notifications." /> : null}
      {failed ? <Notice tone="error" message={userMessage(failed)} /> : null}
      {unread > 0 ? (
        <>
          <Text style={styles.meta} accessibilityLiveRegion="polite">{`${unread} unread`}</Text>
          <Button label="Mark all as read" variant="secondary" loading={all.isPending} disabled={offline} onPress={() => all.mutate()} />
        </>
      ) : null}
      {items.map((n) => (
        <Card key={n.id} title={n.title}>
          {n.read_at ? null : <Text style={styles.label}>New</Text>}
          <Text style={styles.body}>{n.body}</Text>
          <Text style={styles.meta}>{when(n.created_at)}</Text>
          {notificationTarget(n) ? <Button label="Open" accessibilityLabel={`Open: ${n.title}, ${when(n.created_at)}`} variant="secondary" onPress={() => open(n)} /> : null}
          {n.read_at ? null : (
            <Button label="Mark as read" accessibilityLabel={`Mark as read: ${n.title}, ${when(n.created_at)}`} variant="secondary" loading={one.isPending && one.variables === n.id} disabled={offline} onPress={() => one.mutate(n.id)} />
          )}
        </Card>
      ))}
      {list.hasNextPage && !list.isError ? <Button label="Show more" variant="secondary" loading={list.isFetchingNextPage} disabled={offline} onPress={() => list.fetchNextPage()} /> : null}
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
