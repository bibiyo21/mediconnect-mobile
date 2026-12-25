/**
 * The signed-in user's own inbox (6M-6). Title and body are the server's generic text. Held in memory only: the query
 * cache is cleared when the session ends.
 */
import { unwrap, type components } from '@mediconnect/api-client';
import { take } from '@/features/walkins/api';
import { api, prepareWrites } from '@/lib/api';

export type Notification = components['schemas']['NotificationResource'];
export type NotificationPage = { items: Notification[]; next: string | null; /** null: the server did not say, which is not the same as none. */ unread: number | null };

export const notificationKeys = {
  all: ['notifications'] as const,
  list: ['notifications', 'list'] as const,
  unread: ['notifications', 'unread'] as const,
};

export async function fetchNotifications(cursor: string | null): Promise<NotificationPage> {
  const result = await api.GET('/notifications', { params: { query: { cursor: cursor ?? undefined } } });
  const items = take<Notification[]>(result);
  const meta = (result.data as { meta?: { next_cursor?: string | null; unread_count?: number } | string } | undefined)?.meta;
  const known = typeof meta === 'object' ? meta : undefined;
  return { items, next: known?.next_cursor ?? null, unread: known?.unread_count ?? null };
}

/** The badge. Null: the server did not say, which is not the same as none. */
export async function fetchUnreadCount(): Promise<number | null> {
  return unwrap(await api.GET('/notifications/unread-count'))?.unread_count ?? null;
}

export async function markRead(id: string): Promise<Notification> {
  await prepareWrites();
  return unwrap(await api.POST('/notifications/{notificationId}/read', { params: { path: { notificationId: id } } }));
}

/** `upToId`: the newest notice the person has seen. Anything newer stays unread. Answers how many are still unread. */
export async function markAllRead(upToId: string): Promise<number | null> {
  await prepareWrites();
  return unwrap(await api.POST('/notifications/read-all', { body: { up_to_id: upToId } }))?.unread_count ?? null;
}
