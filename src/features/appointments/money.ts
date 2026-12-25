/** What a visit's answer says about money and about waiting for the clinic. Nothing is calculated: absent or zero is not shown. */
import type { Appointment, AppointmentDetail } from './api';
import { fee, when } from './copy';

type Money = Pick<Appointment, 'status' | 'due_at_clinic' | 'paid_online' | 'due_online'>;

/** Sent with an amount for the clinic and no online money at all: paid at the clinic, or its reservation fee waived. */
export const paysAtClinic = (visit: Pick<Appointment, 'due_at_clinic' | 'paid_online'>) => visit.due_at_clinic !== undefined && visit.paid_online === undefined;

/** `paid_online` and `due_online` are null for a reader without the right to see payments. */
export function moneyLines(visit: Money): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [];
  const add = (label: string, amount: { amount: number; currency: string } | null | undefined) => {
    if (amount && amount.amount > 0) lines.push({ label, value: fee(amount) });
  };
  // The server sends what it still holds, so more than zero on a visit that will not take place has not gone back.
  add(['CANCELLED', 'EXPIRED', 'NO_SHOW'].includes(visit.status) ? 'Paid online, not returned so far' : 'Paid online', visit.paid_online);
  add('Still to pay online', visit.due_online);
  // No desk payment is recorded yet, so a completed visit keeps the amount and it is not called "due".
  add(visit.status === 'COMPLETED' ? 'Amount for the clinic' : 'To pay at the clinic', visit.due_at_clinic);
  return lines;
}

export const DECLINED_BOOKING = 'The clinic did not accept this booking request, so you do not have this visit.';
export const UNANSWERED_BOOKING = 'The clinic did not answer in time, so this request expired and the time was released. You do not have this visit.';

/**
 * Waiting, declined or unanswered; null otherwise. Only a single read has the history that says "unanswered".
 * `now`: the server's clock where it can be read; the request is ended by the server a little after its deadline.
 */
export function stateText(visit: Pick<Appointment, 'status' | 'confirm_by' | 'cancellation_reason'> & { history?: AppointmentDetail['history'] }, now = Date.now()): string | null {
  if (visit.status === 'PENDING_CONFIRMATION') {
    if (visit.confirm_by && Date.parse(visit.confirm_by) <= now) return `Your visit is not confirmed. The clinic had until ${when(visit.confirm_by)} to answer, so the request is expiring.`;
    const until = visit.confirm_by ? ` The clinic has until ${when(visit.confirm_by)} to answer; after that the request expires.` : '';
    return `Waiting for the clinic to accept. Your visit is not confirmed.${until}`;
  }
  if (visit.status === 'CANCELLED' && visit.cancellation_reason === 'BOOKING_DECLINED') return DECLINED_BOOKING;
  if (visit.status === 'EXPIRED' && visit.history?.some((h) => h.reason === 'APPROVAL_EXPIRED')) return UNANSWERED_BOOKING;
  return null;
}
