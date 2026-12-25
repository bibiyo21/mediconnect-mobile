/**
 * Mark as read, shown before the server answers (the performance standard's one allowed case). A refusal or a lost
 * answer puts back exactly what that press changed; the list is read again once no mark is on its way.
 */
import { ApiError } from '@mediconnect/api-client';
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { markAllRead, markRead, notificationKeys, type Notification, type NotificationPage } from './api';

const MARK = ['notifications', 'mark'] as const;
type List = InfiniteData<NotificationPage, string | null>;
/** What one press changed, so that only that is taken back. */
type Change = { ids: string[]; at: string; count: number; epoch: number };
/** Pressed under an earlier sign-in: the list is somebody else's by now, so its answer changes nothing. */
const theirs = (change: Change | undefined) => !!change && change.epoch !== session.epoch;

/** Every loaded notice through `change`; `delta` moves the server's unread total, which sits on the first page. */
const edit = (list: List | undefined, change: (n: Notification) => Notification, delta: (unread: number) => number): List | undefined =>
  list && {
    ...list,
    pages: list.pages.map((page, i) => ({
      ...page,
      items: page.items.map(change),
      unread: i === 0 && page.unread !== null ? Math.max(0, delta(page.unread)) : page.unread,
    })),
  };

export function useMarkRead() {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  // Read at the press itself: two presses can land before the button is drawn busy.
  const sent = useRef(new Set<string>());
  const list = () => queryClient.getQueryData<List>(notificationKeys.list);
  const write = (next: (old: List | undefined) => List | undefined) => queryClient.setQueryData<List>(notificationKeys.list, next);

  /** Cancels running reads (a late one would show the old state), then marks `wanted` read. */
  async function show(wanted: (n: Notification) => boolean, unread: (ids: string[], was: number) => number): Promise<Change> {
    setFailure(null);
    const epoch = session.epoch;
    await queryClient.cancelQueries({ queryKey: notificationKeys.all });
    const at = new Date().toISOString();
    const ids = list()?.pages.flatMap((p) => p.items).filter((n) => !n.read_at && wanted(n)).map((n) => n.id) ?? [];
    const was = list()?.pages[0]?.unread ?? 0;
    const now = unread(ids, was);
    write((old) => edit(old, (n) => (ids.includes(n.id) ? { ...n, read_at: at } : n), () => now));
    return { ids, at, count: was - now, epoch };
  }

  function takeBack(error: unknown, change: Change | undefined) {
    if (theirs(change)) return;
    // A newer read of the list has no stamp of ours, and its count is the server's own: left alone.
    const ours = (n: Notification) => !!change && change.ids.includes(n.id) && n.read_at === change.at;
    // With no loaded row to go by (the unread ones are on later pages), the count we left behind is the sign.
    const untouched = change?.ids.length ? list()?.pages.flatMap((p) => p.items).some(ours) : list()?.pages[0]?.unread === 0;
    write((old) => edit(old, (n) => (ours(n) ? { ...n, read_at: null } : n), (count) => count + (untouched ? change!.count : 0)));
    const refused = error instanceof ApiError && error.status < 500;
    setFailure(`${refused ? 'Not marked as read.' : 'We could not confirm that it was marked as read.'} ${userMessage(error)}`);
  }

  // Read the truth once the last mark has answered; earlier, it would undo one still on its way.
  const settle = (change: Change | undefined) => {
    if (!theirs(change) && queryClient.isMutating({ mutationKey: MARK }) === 1) void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
  };

  const one = useMutation({
    mutationKey: [...MARK, 'one'],
    mutationFn: markRead,
    onMutate: (id) => show((n) => n.id === id, (ids, was) => was - ids.length),
    onSuccess: (server, _id, change) => {
      if (!theirs(change)) write((old) => edit(old, (n) => (n.id === server.id ? server : n), (count) => count));
    },
    onError: (error, _id, change) => takeBack(error, change),
    onSettled: (_server, _error, id, change) => {
      sent.current.delete(id);
      setPending(new Set(sent.current));
      settle(change);
    },
  });
  const all = useMutation({
    mutationKey: [...MARK, 'all'],
    mutationFn: markAllRead,
    onMutate: () => show(() => true, () => 0),
    onError: (error, _upTo, change) => takeBack(error, change),
    // A "mark all" that works also answers an earlier single failure.
    onSuccess: (unread, _upTo, change) => {
      if (theirs(change)) return;
      setFailure(null);
      if (unread !== null) write((old) => edit(old, (n) => n, () => unread));
    },
    onSettled: (_unread, _error, _upTo, change) => settle(change),
  });

  return {
    failure,
    pending,
    markingAll: all.isPending,
    mark: (id: string) => {
      if (sent.current.has(id)) return;
      sent.current.add(id);
      setPending(new Set(sent.current));
      one.mutate(id);
    },
    markAll: (upToId: string) => {
      if (!all.isPending) all.mutate(upToId);
    },
  };
}
