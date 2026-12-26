/** What a visit's answer says about money and about waiting for the clinic. Nothing is calculated: absent or zero is not shown. */
import type { Payment } from '@/features/payments/api';
import type { Appointment, AppointmentDetail } from './api';
import { fee, when } from './copy';

type Money = Pick<Appointment, 'status' | 'due_at_clinic' | 'paid_online' | 'due_online' | 'paid_at_clinic'>;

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
  add('Paid at the clinic', visit.paid_at_clinic);
  // What is left, as the server counts it: the clinic's records are already taken off.
  add(visit.status === 'COMPLETED' ? 'Still to pay at the clinic' : 'To pay at the clinic', visit.due_at_clinic);
  return lines;
}

type Ending = Pick<Appointment, 'status'> & Partial<Pick<Appointment, 'cancellation_reason' | 'expiry_reason'>> & { history?: AppointmentDetail['history'] };

/** Why a request ended without a visit: the clinic turned it down, never answered, or could no longer answer. */
const ENDED = {
  BOOKING_DECLINED: { label: 'Declined by the clinic', text: 'The clinic declined this request.' },
  CLINIC_DID_NOT_ANSWER: { label: 'Not answered in time', text: 'The clinic did not answer in time, so this request ended.' },
  PAYMENT_TOO_LATE_FOR_CLINIC: { label: 'Paid too late', text: 'Your payment came too late for the clinic to answer before the visit, so this request ended.' },
};

export function ending(visit: Ending): (typeof ENDED)[keyof typeof ENDED] | null {
  if (visit.status === 'CANCELLED') return visit.cancellation_reason === 'BOOKING_DECLINED' ? ENDED.BOOKING_DECLINED : null;
  if (visit.status !== 'EXPIRED') return null;
  if (visit.expiry_reason) return ENDED[visit.expiry_reason];
  // Without the server's reason, the history of a single read says that the clinic never answered.
  return visit.history?.some((h) => h.reason === 'APPROVAL_EXPIRED') ? ENDED.CLINIC_DID_NOT_ANSWER : null;
}

/** What the payment's refund record shows about the money, and nothing where it shows no return under way or done. */
function returned(refund: Payment['refund']): string {
  if (refund?.status === 'SUCCEEDED') return ' The money you paid was returned.';
  return refund?.status === 'APPROVED' || refund?.status === 'PROCESSING' ? ' The money you paid is being returned.' : '';
}

/**
 * Waiting, or ended without a visit; null otherwise. `now`: the server's clock where it can be read; the request is ended
 * by the server a little after its deadline. `refund`: the payment's; without it nothing is said about money returned.
 */
export function stateText(visit: Ending & Pick<Appointment, 'confirm_by' | 'paid_online'>, now = Date.now(), refund: Payment['refund'] = null): string | null {
  if (visit.status === 'PENDING_CONFIRMATION') {
    if (!visit.confirm_by) return 'Your visit is not confirmed yet. The clinic has not answered.';
    const at = when(visit.confirm_by);
    const paid = (visit.paid_online?.amount ?? 0) > 0;
    if (Date.parse(visit.confirm_by) <= now) return `The clinic had until ${at} to answer. This request is ending. You do not have a visit.${paid ? ' All the money you paid is returned.' : ''}`;
    return paid
      ? `We received your payment. Your visit is not confirmed yet. The clinic has until ${at} to answer. If it does not, the request ends and all the money you paid is returned.`
      : `Your visit is not confirmed yet. The clinic has until ${at} to answer. If it does not, the request ends.`;
  }
  const why = ending(visit);
  return why ? `${why.text} You do not have a visit.${returned(refund)}` : null;
}

/** For a visit whose reservation fee the clinic's staff waived. Not for one that waits or will not take place. */
export function waivedText(visit: Pick<Appointment, 'status' | 'reservation_fee_waived_by_clinic'>): string | null {
  if (!visit.reservation_fee_waived_by_clinic) return null;
  if (visit.status === 'COMPLETED') return 'The clinic waived the reservation fee.';
  return ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'INTERRUPTED'].includes(visit.status) ? 'The clinic waived the reservation fee. You pay at the clinic.' : null;
}
