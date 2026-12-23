import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { when } from '@/features/appointments/copy';
import { fetchMe } from '@/features/auth/api';
import { fetchNotifications, markAllRead, markRead, notificationKeys, type Notification } from '@/features/notifications/api';
import { targetHref } from '@/features/notifications/open';
import { notificationTarget } from '@/features/notifications/target';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const OPEN_FAILED = 'We could not check where this leads. Press "Open" to try again.';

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
  // A "mark all" that works also answers an earlier single failure.
  const all = useMutation({
    mutationFn: markAllRead,
    onSuccess: () => {
      one.reset();
      return refresh();
    },
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  // Unknown count: what is loaded still tells whether there is anything to mark.
  const unread = list.data?.pages[0]?.unread ?? items.filter((n) => !n.read_at).length;
  const failed = one.error ?? all.error;

  // Where a notice leads can take a read: one at a time, and never after the person has left this list.
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const busy = useRef(false);
  const focused = useRef(true);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => {
      focused.current = false;
    };
  }, []));

  async function open(n: Notification) {
    const target = notificationTarget(n);
    if (!target || busy.current) return;
    busy.current = true;
    setOpening(n.id);
    setOpenFailed(false);
    try {
      const href = await targetHref(target, me.data?.roles.includes('DOCTOR') ?? false);
      if (!focused.current || session.getState().status === 'signedOut') return;
      // Left unread if this fails; the screen is opened either way.
      if (!n.read_at && !offline) one.mutate(n.id);
      router.push(href);
    } catch {
      if (focused.current) setOpenFailed(true);
    } finally {
      busy.current = false;
      setOpening(null);
    }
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
      {openFailed ? <Notice tone="error" message={OPEN_FAILED} /> : null}
      {me.isError && !me.data ? <Button label="Load my account again" variant="secondary" onPress={() => me.refetch()} /> : null}
      {unread > 0 && items[0] ? (
        <>
          <Text style={styles.meta} accessibilityLiveRegion="polite">{`${unread} unread`}</Text>
          <Button label="Mark all as read" variant="secondary" loading={all.isPending} disabled={offline} onPress={() => all.mutate(items[0].id)} />
        </>
      ) : null}
      {items.map((n) => (
        <Card key={n.id} title={n.title}>
          {n.read_at ? null : <Text style={styles.label}>New</Text>}
          <Text style={styles.body}>{n.body}</Text>
          <Text style={styles.meta}>{when(n.created_at)}</Text>
          {notificationTarget(n) ? <Button label="Open" accessibilityLabel={`Open: ${n.title}, ${when(n.created_at)}`} variant="secondary" loading={opening === n.id} disabled={notificationTarget(n)?.screen === 'visit' && !me.data} onPress={() => void open(n)} /> : null}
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
