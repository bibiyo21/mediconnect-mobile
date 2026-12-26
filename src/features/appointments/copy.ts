/** Wording for a patient's visits. Nothing here claims coverage, payment or a refund the server did not report. */
import { formatManilaTime } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { centavosToPesos } from '@/lib/money';
import type { Appointment, AppointmentDetail } from './api';
import { ending, paysAtClinic } from './money';

export type Coverage = NonNullable<AppointmentDetail['coverage']>;
export type CancellationPreview = NonNullable<AppointmentDetail['cancellation_preview']>;

export const STATUS_LABELS: Record<Appointment['status'], string> = {
  PENDING_PAYMENT: 'Waiting for payment (not confirmed)',
  PENDING_CONFIRMATION: 'Waiting for the clinic (not confirmed)',
  CONFIRMED: 'Confirmed',
  CHECKED_IN: 'Checked in',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  NO_SHOW: 'Marked as no-show',
  INTERRUPTED: 'Interrupted',
};

/** A request that ended without a visit says why. */
export const statusLabel = (visit: Parameters<typeof ending>[0]) => ending(visit)?.label ?? STATUS_LABELS[visit.status];

/** "15 January 2030, 9:00 AM (Philippine time)". */
export const when = (iso: string) => `${formatManilaDate(iso)}, ${formatManilaTime(iso)} (Philippine time)`;

export const fee = ({ amount }: { amount: number }) => (amount === 0 ? 'Free' : `₱${centavosToPesos(amount).replace(/\B(?=(\d{3})+\.)/g, ',')}`);

export const placeName = (location: Appointment['location']) => (location ? `${location.clinic_name}, ${location.name}` : 'Online');

/** An agreement to pay replaces the HMO as the payer. */
export const payerName = (visit: Pick<AppointmentDetail, 'payer_type' | 'coverage'>) =>
  visit.payer_type !== 'HMO' ? 'I will pay myself' : visit.coverage?.self_pay_consented ? 'You pay the fee yourself' : 'HMO';

export const COVERAGE_TEXT: Record<Coverage['status'], { label: string; text: string }> = {
  NOT_CHECKED: { label: 'Not checked yet', text: 'The clinic has not checked your coverage. Your visit is still booked.' },
  PENDING: { label: 'Not confirmed yet', text: 'The clinic checks your coverage before or at the visit. Your visit is still booked. Bring your HMO card.' },
  VERIFIED: { label: 'Confirmed by the clinic', text: 'The clinic recorded that your HMO confirmed coverage for this visit. Ask the clinic whether you have anything to pay.' },
  REJECTED: { label: 'Not covered', text: 'The clinic could not confirm coverage. Your visit is still booked.' },
  UNAVAILABLE: { label: 'HMO could not be reached', text: 'The clinic could not reach your HMO, so coverage is not confirmed. Your visit is still booked.' },
  EXPIRED: { label: 'Not checked', text: 'This coverage check is closed without an answer.' },
};

/** The server takes consent until the visit ends. */
export const isLive = (status: Appointment['status']) => ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'INTERRUPTED'].includes(status);

const failed = (coverage: Coverage) => coverage.status === 'REJECTED' || coverage.status === 'UNAVAILABLE';

/** Paying yourself is offered only after a failed check, on a live visit that has a fee. The server decides again. */
export const offersSelfPay = (coverage: Coverage, status: Appointment['status'], amount: number) =>
  failed(coverage) && !coverage.self_pay_consented && isLive(status) && amount > 0;

/** What the patient can do after a failed check: only what is really offered. */
export function nextSteps(coverage: Coverage, canPay: boolean, canCancel: boolean): string {
  if (!failed(coverage)) return '';
  const steps = [coverage.status === 'UNAVAILABLE' && !coverage.blocking_reason ? 'wait' : '', canPay ? 'pay the fee yourself' : '', canCancel ? 'cancel' : ''].filter(Boolean);
  if (steps.length === 0) return '';
  const list = steps.length < 3 ? steps.join(' or ') : `${steps[0]}, ${steps[1]}, or ${steps[2]}`;
  return ` You can ${list}.`;
}

/** The money goes back without anyone deciding: only where the server says so, and names the amount. */
export const returnsByItself = (preview: CancellationPreview) => preview.refund_by_itself === true && !!preview.refund_request_amount;

/**
 * What cancelling would do about money. Worded only from `refund_request_amount`: a request staff decide, never money sent,
 * unless the server says that the money returns by itself.
 * `refunded`: the payment has a refund, so the patient is not sent to the clinic about that money.
 */
export function cancellationOutcome(preview: CancellationPreview, visitFee: { amount: number }, atClinic = false, paidOnline?: { amount: number } | null, mayHavePaid = false, refunded = false): string {
  if (preview.refund_request_amount) {
    if (returnsByItself(preview)) return `Cancelling returns all the money you paid: ${fee(preview.refund_request_amount)}.`;
    const kept = preview.refund_eligibility === 'PARTIAL' ? 'The reservation fee is not returned. ' : '';
    return `${kept}Cancelling will open a refund request for ${fee(preview.refund_request_amount)}. Staff must approve it before any money is returned.`;
  }
  if (visitFee.amount === 0) return 'This visit has no fee.';
  if (atClinic && !mayHavePaid) return 'You did not pay anything online, so there is nothing to refund.';
  // Only where the server says nothing was paid: an amount it did not send proves nothing.
  if (paidOnline?.amount === 0 && !mayHavePaid) return 'We have not received an online payment for this visit. If you have paid, contact the clinic.';
  // No free-cancel time: the reservation fee was never to be returned, so no period "ended".
  const why = preview.free_cancel_until === null ? 'The reservation fee is not returned. ' : 'The free cancellation period has ended. ';
  const ended = preview.refund_eligibility === 'NONE' ? why : '';
  return `${ended}Cancelling will not open a refund request.${refunded ? '' : ' If you have paid, contact the clinic.'}`;
}

/** The free-cancellation cutoff the server reports. Open or ended is the server's answer, never the phone's clock. */
export function freeCancelText(preview: CancellationPreview): string | null {
  if (!preview.free_cancel_until || !preview.refund_eligibility) return null;
  const at = when(preview.free_cancel_until);
  return preview.refund_eligibility === 'FULL' ? `Free cancellation is open until ${at}.` : `Free cancellation ended on ${at}.`;
}

export const REASONS = [
  { value: 'SCHEDULE_CONFLICT', label: 'I have a schedule conflict' },
  { value: 'NO_LONGER_NEEDED', label: 'I no longer need it' },
  { value: 'BOOKED_BY_MISTAKE', label: 'I booked it by mistake' },
  { value: 'OTHER', label: 'Another reason' },
] as const;

export const CANCELLED = 'The visit was cancelled.';
export const CANCEL_CLOSED = 'This visit can no longer be cancelled here, because it has started or you are checked in. Contact the clinic.';
export const CANCEL_GONE = 'This visit changed and can no longer be cancelled. Its current status is shown on this screen.';
export const CANCEL_UNKNOWN = 'We do not know whether the cancellation went through. Press "Yes, cancel it" again; it will not cancel twice.';
export const CONSENT_UNKNOWN = 'We do not know whether your agreement was saved. Press "Pay the fee myself" again; it will not be saved twice.';

/** The server's refusals, reworded: its own text can read as if the visit were lost. */
export const CONSENT_REFUSALS: Record<string, string> = {
  coverage_closed: 'This coverage check can no longer be changed here. Check what is shown now, or contact the clinic.',
  coverage_not_failed: 'The clinic’s answer changed, so your agreement was not saved. Check what is shown now.',
  fee_changed: 'The fee changed, so nothing was saved. Check the fee shown and confirm again.',
};

export const movedText = (startsAt: string) => `Your visit was moved to ${when(startsAt)}.`;
export const DECLINED = 'You declined the new time. Your visit has not changed.';

/** After an agreement to pay, a move keeps it and nothing is asked of the HMO. Otherwise the clinic is asked again. */
export const moveNote = (selfPayConsented: boolean) =>
  selfPayConsented
    ? 'Your agreement to pay the fee yourself stays in place. The clinic is not asked about your HMO again.'
    : 'Moving keeps your visit booked. The clinic is asked to check your HMO coverage again. A coverage the clinic had confirmed is not confirmed for the new time until the clinic records it.';

/** The server counts free cancellation from the new start, and a clinic's request to move ends with the move. */
export function moveCancelNote(visit: Pick<AppointmentDetail, 'fee' | 'payer_type' | 'needs_rescheduling' | 'due_at_clinic' | 'paid_online' | 'starts_at' | 'cancellation_preview'>, mayHavePaid = false): string {
  if (visit.fee.amount === 0 || visit.payer_type === 'HMO') return '';
  if (paysAtClinic(visit)) return mayHavePaid ? '' : 'Nothing was paid online for this visit. Moving does not change that: you pay at the clinic.';
  // Not where moving can lose nothing: the fee is never returned (no time), or nothing is ever kept (free until the start).
  const until = visit.cancellation_preview?.free_cancel_until;
  if (until === null || (until && !visit.needs_rescheduling && Date.parse(until) === Date.parse(visit.starts_at))) return '';
  const clinic = visit.needs_rescheduling ? ' The free cancellation you have because the clinic asked for a new time ends when you move.' : '';
  return `Free cancellation is counted from the new time, so after moving to a closer time you may no longer cancel for free.${clinic}`;
}

export const MOVE_CLOSED = 'This visit changed and can no longer be moved here. Its current status is shown on this screen.';
export const TIMES_STALE = 'We could not refresh the times. Some listed times may be taken.';
export const MOVE_UNKNOWN = 'We do not know whether your visit was moved. Press "Confirm new time" again; it will not move twice.';
export const MOVE_CHECK = 'We could not tell whether your earlier request moved this visit. Check the time shown on this screen.';
/** One plain message per reason. `again`: another time may still work; otherwise the visit cannot be moved here. */
export const MOVE_REFUSALS: Record<string, { text: string; again?: boolean }> = {
  reschedule_patient_only: { text: 'Only the patient or their guardian can move this visit here. Contact the clinic.' },
  reschedule_not_confirmed: { text: 'Only a confirmed visit can be moved. Its current status is shown on this screen.' },
  reschedule_started: { text: 'This visit has already started, so it cannot be moved. Contact the clinic.' },
  reschedule_needs_approval: { text: 'The clinic approved this time, so only the clinic can change it. Ask the clinic for a new time, or cancel and book again.' },
  reschedule_terms_changed: { text: 'The clinic’s payment or approval rules for that time are different, so your visit was not moved. Choose another time, ask the clinic, or cancel and book again.', again: true },
  reschedule_window_closed: { text: 'It is now too close to the visit to move this paid visit here. Contact the clinic.' },
  reschedule_other_patient: { text: 'The held time was for a different patient. Please choose a time again.', again: true },
  reschedule_other_service: { text: 'That time is for a different service. Choose another time. To change the service, contact the clinic.', again: true },
  reschedule_price_differs: { text: 'The fee for this service has changed, so this visit cannot be moved. Contact the clinic.' },
};

export const PROPOSAL_CLOSED = 'This proposed time is no longer open. Check the time shown on this screen.';
export const PROPOSAL_CHANGED = 'The proposed time changed while you were looking. Check what is shown now.';
export const PROPOSAL_CHECK = 'We could not tell whether your earlier answer went through. Check the time shown on this screen.';
export const ANSWER_UNKNOWN = {
  accept: 'We do not know whether your visit was moved. Press "Yes, accept new time" again; it will not move twice.',
  decline: 'We do not know whether your answer was received. Press "Yes, decline it" again; it will not be sent twice.',
};
export const PROPOSAL_REFUSALS: Record<string, string> = {
  proposal_closed: PROPOSAL_CLOSED,
  reschedule_patient_only: 'Only the patient or their guardian can answer this. Contact the clinic.',
  reschedule_not_confirmed: 'Only a confirmed visit can be moved. Its current status is shown on this screen.',
  reschedule_started: 'This visit has already started, so it cannot be moved. Contact the clinic.',
  reschedule_price_differs: 'The fee for this service has changed, so this time cannot be accepted. Contact the clinic.',
};

/** No cancellation line for an HMO visit with a fee: the server sends no time, and it is not "free". */
export function acceptRule(visit: Pick<AppointmentDetail, 'fee' | 'payer_type' | 'skew'>, until: string | null): string {
  // The server's clock where its `Date` header can be read, not the phone's.
  const now = Date.now() + (visit.skew ?? 0);
  if (visit.fee.amount === 0) return 'This visit has no fee.';
  if (visit.payer_type === 'HMO' || !until) return '';
  return Date.parse(until) > now
    ? `If you accept, free cancellation applies until ${when(until)}.`
    : `If you accept, you cannot cancel for free: free cancellation for the new time ended on ${when(until)}.`;
}
