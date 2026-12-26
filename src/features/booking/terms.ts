/**
 * The clinic's terms for a held time (booking fees increment 19). Every amount and rule is the server's: nothing here
 * adds, subtracts or decides. While the platform switch is off the server answers 404 and booking is as before.
 */
import type { components } from '@mediconnect/api-client';
import { fee as peso, when } from '@/features/appointments/copy';
import { take } from '@/features/walkins/api';
import { api } from '@/lib/api';

export type Terms = components['schemas']['HoldTermsResource'];
export type PaymentOption = Terms['payment_options'][number];
export type Choice = PaymentOption['choice'];

export const termsKey = (reservationId: string, payer: Terms['payer_type']) => ['booking-terms', reservationId, payer] as const;

/**
 * Null only on the API's own 404 (no terms to accept). Any other failure throws, a 404 from a proxy or firewall too:
 * the app never falls back to the old flow by itself.
 */
export async function fetchTerms(reservationId: string, payer: Terms['payer_type']): Promise<Terms | null> {
  const result = await api.GET('/availability/holds/{reservationId}/terms', { params: { path: { reservationId }, query: { payer_type: payer } } });
  const own = result.error as { success?: unknown; code?: unknown } | undefined;
  if (result.response.status === 404 && own?.success === false && own.code === 'NOT_FOUND') return null;
  return take<Terms>(result);
}

export const TERMS_CHANGED = 'The price or rules changed, so nothing was booked. Check the changes, then try again.';
export const UPDATE_REQUIRED = 'This version of the app is too old to book here, so nothing was booked. Update the app, then try again.';
export const PAID_THEN_APPROVED = 'First you pay online. Then the clinic must approve your request before your visit is confirmed. If the clinic declines or does not answer in time, all the money you paid is returned. If you do not pay in time, the time is released and you do not have a visit. Online payment is still being set up and may not work yet.';
export const AFTER_PAYING = 'After you pay, the clinic must still approve your request.';
/** Payment is no longer offered while the time is still reserved, at a clinic that approves by hand. */
export const PAY_GONE_BY_HAND = 'This visit can no longer be paid for here. The clinic may not have enough time left to answer before it. Book another time, or contact the clinic.';
export const CHOOSE_PAYMENT = 'Choose how to pay.';
export const APPROVAL_NOTE = 'The clinic must approve your request before your visit is confirmed. If it does not answer in time, the request ends and the time is released.';
/** The last sentence stays until a payment provider is connected. */
export const PAYMENT_CONFIRMS = 'Your visit is confirmed only after you pay online. If you do not pay in time, the time is released and you do not have a visit. Online payment is still being set up and may not work yet.';

/** The one way offered needs no question; with several, only what the patient picked and is still offered. */
export const chosenOption = (terms: Terms, choice: Choice | null): PaymentOption | undefined =>
  terms.payment_options.length === 1 ? terms.payment_options[0] : terms.payment_options.find((o) => o.choice === choice);

/** `approval_mode` on the CLINIC choice may differ from the booking's. */
export const byHand = (terms: Terms, option: PaymentOption | undefined) => (option?.approval_mode ?? terms.approval_mode) === 'MANUAL';

/** Paid online first, then the clinic approves. Before a choice: only where that is true of every way offered. */
export function paidThenApproved(terms: Terms, option: PaymentOption | undefined): boolean {
  const ways = option ? [option] : terms.payment_options;
  return ways.length > 0 && ways.every((o) => o.choice !== 'CLINIC' && byHand(terms, o));
}

export function optionLabel({ choice, online_due, at_clinic_due }: PaymentOption): string {
  if (choice === 'CLINIC') return `Pay at the clinic: nothing now, ${peso(at_clinic_due)} at the clinic`;
  if (choice === 'RESERVATION_FEE') return `Pay the reservation fee: ${peso(online_due)} online now, ${peso(at_clinic_due)} at the clinic`;
  return `Pay everything online: ${peso(online_due)} now, ${at_clinic_due.amount > 0 ? `${peso(at_clinic_due)}` : 'nothing'} at the clinic`;
}

/** Only what the server reports took something off. */
export function followUpText({ follow_up_reduction, reservation_fee }: Terms): string | null {
  if (follow_up_reduction.amount <= 0) return null;
  const because = 'because our records show an earlier completed visit.';
  return reservation_fee.amount === 0
    ? `Follow-up visit: you do not pay the ${peso(follow_up_reduction)} reservation fee, ${because}`
    : `Follow-up visit: the reservation fee is ${peso(follow_up_reduction)} lower, ${because}`;
}

/** `now`: the server's clock, where it can be read. */
export function cancellationText(terms: Terms, option: PaymentOption | undefined, now: number): string {
  if (option?.choice === 'CLINIC') return 'You do not pay anything online, so there is nothing to refund if you cancel.';
  const until = terms.cancellation.free_cancel_until;
  return Date.parse(until) > now
    ? `You can cancel for free until ${when(until)}. If you paid online, cancelling before then sends a refund request, which staff must approve. After that, no refund request is sent.`
    : `Free cancellation for this time ended on ${when(until)}. If you cancel, no refund request is sent.`;
}

/** The cancellation rule where the payment comes before the clinic's approval. */
export function cancellationBeforeApproval(terms: Terms, option: PaymentOption | undefined, now: number): string {
  const after = cancellationText(terms, option, now);
  return `If you cancel before the clinic answers, all the money you paid is returned. After the clinic approves: ${after.charAt(0).toLowerCase()}${after.slice(1)}`;
}

const NAMES: Record<Choice, string> = { CLINIC: 'Paying at the clinic', RESERVATION_FEE: 'Paying the reservation fee online', FULL_ONLINE: 'Paying all online' };

/** What differs between the terms the patient saw and the ones in force now, in plain words. */
export function termChanges(was: Terms, now: Terms): string[] {
  const changes: string[] = [];
  const say = (value: { amount: number }) => (value.amount === 0 ? 'none' : peso(value));
  const money = (label: string, before: { amount: number }, after: { amount: number }) => {
    if (before.amount !== after.amount) changes.push(`${label}: was ${say(before)}, now ${say(after)}`);
  };
  money('Consultation fee', was.consultation_fee, now.consultation_fee);
  money('Reservation fee', was.reservation_fee, now.reservation_fee);
  money('Follow-up reduction', was.follow_up_reduction, now.follow_up_reduction);
  // An HMO visit shows no amounts beyond the listed fee.
  if (now.payer_type !== 'HMO') money('Total for this visit', was.total_due, now.total_due);
  for (const after of now.payment_options) {
    const before = was.payment_options.find((o) => o.choice === after.choice);
    if (!before) changes.push(`${NAMES[after.choice]} is now offered.`);
    else {
      if (after.choice === 'CLINIC') money('Pay at the clinic', before.at_clinic_due, after.at_clinic_due);
      else if (after.choice === 'FULL_ONLINE') money('Pay everything online', before.online_due, after.online_due);
      else {
        money('Pay the reservation fee, online', before.online_due, after.online_due);
        money('Pay the reservation fee, at the clinic', before.at_clinic_due, after.at_clinic_due);
      }
      if (byHand(was, before) !== byHand(now, after)) changes.push(`${NAMES[after.choice]} ${byHand(now, after) ? 'now needs' : 'no longer needs'} the clinic’s approval.`);
    }
  }
  for (const before of was.payment_options) {
    if (!now.payment_options.some((o) => o.choice === before.choice)) changes.push(`${NAMES[before.choice]} is no longer offered.`);
  }
  if (was.cancellation.free_cancel_until !== now.cancellation.free_cancel_until) changes.push(`Free cancellation now ends on ${when(now.cancellation.free_cancel_until)}.`);
  if (now.payment_options.length === 0 && byHand(was, undefined) !== byHand(now, undefined)) changes.push(`This visit ${byHand(now, undefined) ? 'now needs' : 'no longer needs'} the clinic’s approval.`);
  return changes.length ? changes : ['The clinic’s booking rules changed.'];
}
