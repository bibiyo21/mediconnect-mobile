/** Which screen a notification is about. `data` holds identifiers only; anything unexpected opens nothing. */
import type { Notification } from './api';

export type Target = { screen: 'visit' | 'walkin'; id: string } | { screen: 'presence' } | { screen: 'earnings' } | { screen: 'invitations' } | null;

/** Identifiers go into a path, so nothing but letters, digits and hyphens. */
const id = (value: string | undefined) => (value && /^[A-Za-z0-9-]{1,64}$/.test(value) ? value : null);

export function notificationTarget({ type, data }: Pick<Notification, 'type' | 'data'>): Target {
  const visit = id(data.appointment_id);
  if (visit) return { screen: 'visit', id: visit };
  const entry = id(data.entry_id) ?? id(data.walkin_entry_id);
  if (entry) return { screen: 'walkin', id: entry };
  // The screen lists every open invitation, so the id in `data` is not put in the route.
  if (type === 'clinics.member_invited') return { screen: 'invitations' };
  if (type.startsWith('presence.')) return { screen: 'presence' };
  return type.startsWith('payouts.') ? { screen: 'earnings' } : null;
}
