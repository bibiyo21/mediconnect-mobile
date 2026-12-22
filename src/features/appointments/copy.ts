/** Wording for a patient's visits. Nothing here claims coverage, payment or a refund the server did not report. */
import { formatManilaTime } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { centavosToPesos } from '@/lib/money';
import type { Appointment, AppointmentDetail } from './api';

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

/** "15 January 2030, 9:00 AM (Philippine time)". */
export const when = (iso: string) => `${formatManilaDate(iso)}, ${formatManilaTime(iso)} (Philippine time)`;

export const fee = ({ amount }: { amount: number }) => (amount === 0 ? 'Free' : `₱${centavosToPesos(amount).replace(/\B(?=(\d{3})+\.)/g, ',')}`);

export const placeName = (location: Appointment['location']) => (location ? `${location.clinic_name}, ${location.name}` : 'Online');

/** An agreement to pay replaces the HMO as the payer. */
export const payerName = (visit: Pick<AppointmentDetail, 'payer_type' | 'coverage'>) =>
  visit.payer_type !== 'HMO' ? 'Self-pay' : visit.coverage?.self_pay_consented ? 'You pay the fee yourself' : 'HMO';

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
  const steps = [coverage.status === 'UNAVAILABLE' ? 'wait' : '', canPay ? 'pay the fee yourself' : '', canCancel ? 'cancel' : ''].filter(Boolean);
  if (steps.length === 0) return '';
  const list = steps.length < 3 ? steps.join(' or ') : `${steps[0]}, ${steps[1]}, or ${steps[2]}`;
  return ` You can ${list}.`;
}

/** What cancelling would do about money. Worded only from `refund_request_amount`: a request staff decide, never money sent. */
export function cancellationOutcome(preview: CancellationPreview, visitFee: { amount: number }): string {
  if (preview.refund_request_amount) {
    return `Cancelling will open a refund request for ${fee(preview.refund_request_amount)}. Staff must approve it before any money is returned.`;
  }
  if (visitFee.amount === 0) return 'This visit has no fee.';
  const ended = preview.refund_eligibility === 'NONE' ? 'The free cancellation period has ended. ' : '';
  return `${ended}Cancelling will not open a refund request. If you have paid, contact the clinic.`;
}

/** The free-cancellation cutoff the server reports. Open or ended is the server's answer, never the phone's clock. */
export function freeCancelText(preview: CancellationPreview): string | null {
  if (!preview.free_cancel_until || !preview.refund_eligibility) return null;
  const at = when(preview.free_cancel_until);
  return preview.refund_eligibility === 'NONE' ? `Free cancellation ended on ${at}.` : `Free cancellation is open until ${at}.`;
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
