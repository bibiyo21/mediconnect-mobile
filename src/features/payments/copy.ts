/** Wording for a visit's payment, worded only from what the server reported. */
import type { AppointmentDetail } from '@/features/appointments/api';
import { fee } from '@/features/appointments/copy';
import type { Payment, PaymentMethod } from './api';

export const METHODS: readonly { value: PaymentMethod; label: string }[] = [
  { value: 'GCASH', label: 'GCash' },
  { value: 'MAYA', label: 'Maya' },
  { value: 'CARD_VISA', label: 'Visa card' },
  { value: 'CARD_MASTERCARD', label: 'Mastercard' },
];
const methodName = (method: PaymentMethod) => METHODS.find((m) => m.value === method)?.label ?? method;

export const isOpen = (p: Payment) => ['INITIATED', 'PENDING', 'AUTHORIZED'].includes(p.status);
/** Ended without money: another try may be made. */
export const isDead = (p: Payment) => ['FAILED', 'EXPIRED', 'CANCELLED'].includes(p.status);

/** A refund that ended with no money (D-10e, `CLOSED`) is treated as none. */
export const moneyRefund = (p: Payment) => (p.refund && p.refund.status !== 'CLOSED' ? p.refund : null);

/** Money that was received and is not kept for the visit: the server ranks such a payment below an open one. */
export const goingBack = (p: Payment) => !['PATIENT_CANCELLATION', 'DOCTOR_CANCELLATION', undefined].includes(moneyRefund(p)?.reason_code);

export const GIVEN_UP = 'If money for the payment you cancelled still arrives, it is returned in full.';
export const CANCEL_PENDING = 'You asked to cancel this payment, so money paid for it may be returned. To go on with it, press "Continue with this payment" first.';

export const PAY_UNKNOWN = 'We do not know whether the payment was started. Press "Try again"; it will not start it twice.';
export const PAY_UNAVAILABLE = 'Online payment is not available right now. Your visit is not confirmed. Try again later, or contact the clinic.';
/** The website's sentence, word for word. */
export const UNDER_REVIEW = 'We received a payment that does not match the amount. Our finance team is checking it. Do not pay again.';
export const PAY_REFUSALS: Record<string, string> = {
  payment_in_progress: 'A payment with another method is already in progress. Finish it, or cancel it and then choose another method.',
  payment_under_review: UNDER_REVIEW,
  hold_expired: 'The reserved time has ended, so it can no longer be paid for. Book again.',
  not_awaiting_payment: 'This visit is no longer waiting for payment.',
  approval_time_passed: 'It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.',
};

/**
 * Why an unpaid visit cannot be paid online, from the server's `pay_blocked_reason`. Null for an ended reservation: the
 * ended texts say that. No reason (an older server) and `not_awaiting_payment` get the general text.
 */
export function payBlockedText(reason: AppointmentDetail['pay_blocked_reason']): string | null {
  if (reason === 'hold_expired') return null;
  if (reason === 'approval_time_passed' || reason === 'payment_under_review') return PAY_REFUSALS[reason];
  return reason === 'not_the_payer' ? 'Only the patient, or the person who manages their care here, can pay for this visit.' : PAY_UNAVAILABLE;
}

export const CANCEL_UNKNOWN = 'We do not know whether the payment was cancelled. Check its status before doing anything else.';
export const CANCEL_REFUSALS: Record<string, string> = {
  payment_already_paid: 'This payment was already made, so it cannot be cancelled.',
  payment_not_cancellable: 'The payment could not be cancelled yet. Check its status and try again.',
  payment_under_review: PAY_REFUSALS.payment_under_review,
};

/** Only https is opened. No wallet app link is known until a provider is chosen (D-05). */
export function safeLink(next: Payment['next_action']): string | null {
  if (!next?.url || next.type === 'NONE') return null;
  return /^https:\/\/[^\s/\\?#@]+([/?#]\S*)?$/i.test(next.url) ? next.url : null;
}

export function refundText({ status, amount }: NonNullable<Payment['refund']>): string {
  const money = fee(amount);
  if (status === 'SUCCEEDED') return `${money} was refunded.`;
  if (status === 'REQUESTED') return `A refund of ${money} is requested and waits for staff approval. No money has been returned yet.`;
  if (status === 'REJECTED') return `The refund of ${money} was not approved. Contact the clinic.`;
  if (status === 'FAILED') return `A refund of ${money} did not go through. Contact the clinic.`;
  return `A refund of ${money} is approved but not completed yet.`;
}

/** A visit in one of these was confirmed by some other means, so "not confirmed" would be false. */
const CONFIRMED_VISIT: Payment['appointment_status'][] = ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'];

/** Money that arrived for a payment that had been cancelled: it goes back in full and confirms nothing (D-10c). */
function returnedText({ status, amount }: NonNullable<Payment['refund']>, visit: Payment['appointment_status']): string {
  const money = fee(amount);
  const back = status === 'SUCCEEDED' ? `It was returned in full: ${money} was refunded.`
    : status === 'FAILED' || status === 'REJECTED' ? `Returning ${money} did not go through. Contact the clinic.`
      : 'It is being returned in full.';
  return `This payment had been cancelled. ${back}${CONFIRMED_VISIT.includes(visit) ? '' : ' Your visit is not confirmed.'}`;
}

export function outcome(p: Payment): { tone: 'error' | 'success' | 'info'; text: string } {
  const unpaid = p.appointment_status === 'PENDING_PAYMENT';
  const tail = unpaid ? ' Your visit is not confirmed.' : '';
  // Money arrived but not the amount asked for: finance is checking it, whatever the payment's status says.
  if (p.under_review) return { tone: 'info', text: `${UNDER_REVIEW}${tail}` };
  if (isOpen(p)) return { tone: 'info', text: `Your ${methodName(p.method)} payment of ${fee(p.amount)} is not confirmed yet.` };
  if (p.status === 'FAILED') return { tone: 'error', text: `The payment did not go through.${tail}` };
  if (p.status === 'EXPIRED') return { tone: 'error', text: `The payment expired before it was completed.${tail}` };
  if (p.status === 'CANCELLED') return { tone: 'error', text: `The payment was cancelled.${tail}` };
  const received = `We received your ${methodName(p.method)} payment of ${fee(p.amount)}.`;
  const refund = moneyRefund(p);
  if (refund?.reason_code === 'PAYMENT_CANCELLED_BY_PAYER') return { tone: 'info', text: `${received} ${returnedText(refund, p.appointment_status)}` };
  if (refund) return { tone: 'info', text: `${received} ${refundText(refund)}` };
  if (p.appointment_status === 'CONFIRMED') return { tone: 'success', text: `${received} Your visit is confirmed.` };
  if (p.appointment_status === 'CANCELLED') return { tone: 'info', text: `${received} The visit is cancelled. Contact the clinic about a refund.` };
  if (unpaid || p.appointment_status === 'EXPIRED') return { tone: 'error', text: `${received} The visit is not confirmed. Contact the clinic.` };
  // Money received is not a confirmed visit.
  return { tone: p.appointment_status === 'PENDING_CONFIRMATION' ? 'info' : 'success', text: received };
}
