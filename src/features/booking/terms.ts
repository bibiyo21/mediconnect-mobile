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
/** A refusal for want of terms, while they are not read yet. */
export const NOTHING_BOOKED = 'The price or rules changed, so nothing was booked.';
export const UPDATE_REQUIRED = 'This version of the app is too old to book here, so nothing was booked. Update the app, then try again.';
export const PAID_THEN_APPROVED = 'First you pay online. Then the clinic must approve your request before your visit is confirmed. If the clinic declines or does not answer in time, all the money you paid is returned. If you do not pay in time, the time is released and you do not have a visit. Online payment is still being set up and may not work yet.';
export const AFTER_PAYING = 'After you pay, the clinic must still approve your request.';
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

export const NOTHING_ONLINE = 'You can cancel until your visit starts. You pay nothing online, so there is nothing to refund.';
/** An HMO visit keeps its own sentence. */
export const HMO_NOTHING_ONLINE = 'You do not pay anything online, so there is nothing to refund if you cancel.';

/** The chosen way to pay, or before a choice at least one way offered, is paid online. */
export const paysOnline = (terms: Terms, option: PaymentOption | undefined) => (option ? [option] : terms.payment_options).some((o) => o.choice !== 'CLINIC');

/** What cancelling returns. `now`: the server's clock, where it can be read. The amount kept is the server's. */
export function cancellationText(terms: Terms, option: PaymentOption | undefined, now: number): string {
  if (!paysOnline(terms, option)) return NOTHING_ONLINE;
  const { free_cancel_until: until, kept_after_deadline: kept } = terms.cancellation;
  if (kept.amount === 0) return 'If you cancel before your visit starts, nothing is kept. If you paid online, cancelling sends a refund request for all the money you paid, which staff must approve.';
  const k = peso(kept);
  const text = until === null
    ? `The reservation fee is not refundable. If you paid online and cancel, ${k} is not returned. If you paid more, cancelling sends a refund request for the rest, which staff must approve.`
    : Date.parse(until) > now
      ? `You can cancel for free until ${when(until)}. If you paid online, cancelling before then sends a refund request for all the money you paid. If you cancel later, ${k} of it is not returned, and the refund request is for the rest, if you paid more. Staff must approve a refund request.`
      : `Free cancellation for this time ended on ${when(until)}. If you paid online and cancel, ${k} is not returned. If you paid more, cancelling sends a refund request for the rest, which staff must approve.`;
  return `${text} If the clinic or doctor cancels, nothing is kept.`;
}

/** What a missed visit keeps of the money paid online; null where it keeps nothing or nothing is paid online. */
export function missedVisitText(terms: Terms, option: PaymentOption | undefined): string | null {
  const { late_grace_minutes: minutes, kept } = terms.no_show;
  if (!paysOnline(terms, option) || kept.amount === 0) return null;
  return `If you do not come, the clinic can record a missed visit from ${minutes} minutes after the start. Then ${peso(kept)} of the money you paid online is not returned.`;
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
  // Refund rules matter only where a way to pay online is offered: nothing is kept of money paid at the clinic.
  if (paysOnline(now, undefined)) {
    const { rule, free_cancel_until: until, kept_after_deadline: kept } = now.cancellation;
    if (was.cancellation.free_cancel_until !== until) {
      if (until === null) changes.push('The reservation fee is now not refundable if you cancel.');
      // Under a deadline with nothing kept, an end of free cancellation would be untrue.
      else if (kept.amount > 0 || rule === 'FREE') changes.push(`Free cancellation now ends ${when(until)}`);
    }
    money(rule === 'NON_REFUNDABLE' ? 'Not returned if you cancel' : 'Not returned if you cancel late', was.cancellation.kept_after_deadline, kept);
    money('Not returned if you do not come', was.no_show.kept, now.no_show.kept);
  }
  const minutes = now.no_show.late_grace_minutes;
  if (was.no_show.late_grace_minutes !== minutes) changes.push(`The clinic can now record a missed visit from ${minutes} minutes after the start.`);
  if (now.payment_options.length === 0 && byHand(was, undefined) !== byHand(now, undefined)) changes.push(`This visit ${byHand(now, undefined) ? 'now needs' : 'no longer needs'} the clinic’s approval.`);
  return changes.length ? changes : ['The clinic’s booking rules changed.'];
}
