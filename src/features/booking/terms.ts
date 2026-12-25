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
export const CHOOSE_PAYMENT = 'Choose how to pay.';
export const APPROVAL_NOTE = 'The clinic must accept your request before your visit is confirmed. If it does not answer in time, the request expires and the time is released.';
export const PAYMENT_CONFIRMS = 'Reserving does not confirm your visit; payment does. You can pay on the next screens. An unpaid time is released and you will not have a visit.';

/** The one way offered needs no question; with several, only what the patient picked and is still offered. */
export const chosenOption = (terms: Terms, choice: Choice | null): PaymentOption | undefined =>
  terms.payment_options.length === 1 ? terms.payment_options[0] : terms.payment_options.find((o) => o.choice === choice);

/** `approval_mode` on the CLINIC choice may differ from the booking's. */
export const byHand = (terms: Terms, option: PaymentOption | undefined) => (option?.approval_mode ?? terms.approval_mode) === 'MANUAL';

export function optionLabel({ choice, online_due, at_clinic_due }: PaymentOption): string {
  if (choice === 'CLINIC') return `Pay at the clinic: nothing now, ${peso(at_clinic_due)} at the clinic`;
  if (choice === 'RESERVATION_FEE') return `Pay the reservation fee now: ${peso(online_due)} online, then ${peso(at_clinic_due)} at the clinic`;
  return `Pay all online: ${peso(online_due)} now${at_clinic_due.amount > 0 ? `, then ${peso(at_clinic_due)} at the clinic` : ', nothing at the clinic'}`;
}

/** Only what the server reports took something off. */
export function followUpText({ follow_up_reduction, reservation_fee }: Terms): string | null {
  if (follow_up_reduction.amount <= 0) return null;
  const because = 'because our records show an earlier completed visit.';
  return reservation_fee.amount === 0
    ? `Follow-up visit: the reservation fee of ${peso(follow_up_reduction)} is waived, ${because}`
    : `Follow-up visit: ${peso(follow_up_reduction)} was taken off the reservation fee, ${because}`;
}

/** `now`: the server's clock, where it can be read. */
export function cancellationText(terms: Terms, option: PaymentOption | undefined, now: number): string {
  if (option?.choice === 'CLINIC') return 'Nothing is paid online, so cancelling moves no money. Please cancel if you cannot come.';
  const until = terms.cancellation.free_cancel_until;
  return Date.parse(until) > now
    ? `Free cancellation until ${when(until)}. After that, cancelling does not open a refund. A refund is a request that staff approve.`
    : `Free cancellation for this time ended on ${when(until)}, so cancelling does not open a refund.`;
}

const NAMES: Record<Choice, string> = { CLINIC: 'Paying at the clinic', RESERVATION_FEE: 'Paying the reservation fee online', FULL_ONLINE: 'Paying all online' };

/** What differs between the terms the patient saw and the ones in force now, in plain words. */
export function termChanges(was: Terms, now: Terms): string[] {
  const changes: string[] = [];
  // `zero`: a fee or reduction that is not there is "none"; only a price is "Free".
  const money = (label: string, before: { amount: number; currency: string }, after: { amount: number; currency: string }, zero?: string) => {
    const say = (value: typeof before) => (value.amount === 0 && zero ? zero : peso(value));
    if (before.amount !== after.amount) changes.push(`${label} was ${say(before)}, now ${say(after)}.`);
  };
  money('Consultation fee', was.consultation_fee, now.consultation_fee);
  money('Reservation fee', was.reservation_fee, now.reservation_fee, 'none');
  money('Follow-up reduction', was.follow_up_reduction, now.follow_up_reduction, 'none');
  for (const after of now.payment_options) {
    const before = was.payment_options.find((o) => o.choice === after.choice);
    if (!before) changes.push(`${NAMES[after.choice]} is now offered.`);
    else {
      money(`${NAMES[after.choice]}: the amount now`, before.online_due, after.online_due);
      money(`${NAMES[after.choice]}: the amount at the clinic`, before.at_clinic_due, after.at_clinic_due);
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
