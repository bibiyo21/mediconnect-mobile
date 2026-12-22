/**
 * Plain-language copy for the patient's walk-in screens. Keyed by the server's codes only; never shows server internals,
 * other patients, counts or names. Nothing here promises a time, coverage or that the doctor will see the patient today.
 */
import { ApiError } from '@mediconnect/api-client';
import { userMessage } from '@/lib/errors';
import { WalkInError } from './api';
import type { JoinPreview, MyEntry } from './patientApi';

export const ESTIMATE_NOTE = 'This is an estimate, not a guarantee.';
export const MAY_NOT_BE_SERVED = 'You may not be served today.';
export const HMO_NOTE = 'Only the clinic can confirm HMO coverage. The name you type is not checked by MediConnect.';
export const SAVED_CARD_NOTE = 'The clinic checks this card. Your coverage is not confirmed until the clinic says so. Bring the card: the clinic sees only its last 4 characters here.';
export const TYPE_NAME_INSTEAD = 'Type the HMO name instead';
export const CARDS_FAILED = 'Your saved cards could not load. You can still type the HMO name, or pay yourself.';
/** A refused card never stops the join: the other ways stay on the form. */
export const cardRefusedText = (reason: string) => `${reason.replace(/ You can still book and pay for the visit yourself\./, '')} You are not in the queue yet. Choose another card, type the HMO name, or pay yourself.`;

/** The clinic's answer for a saved card, while the place is live. Only VERIFIED says confirmed; no answer ever costs the place. */
export const WALKIN_COVERAGE: Record<NonNullable<MyEntry['coverage']>['status'], string> = {
  NOT_CHECKED: 'HMO coverage: not confirmed. The clinic has not checked it. Bring your HMO card.',
  PENDING: 'HMO coverage: not confirmed yet. The clinic checks it. Bring your HMO card.',
  VERIFIED: 'HMO coverage: the clinic recorded it as confirmed for this visit. Ask the clinic whether you have anything to pay.',
  REJECTED: 'HMO coverage: the clinic could not confirm it. You keep your place and can pay at the clinic yourself.',
  UNAVAILABLE: 'HMO coverage: the clinic could not reach your HMO, so it is not confirmed. You keep your place and can pay at the clinic yourself.',
  EXPIRED: 'HMO coverage: not confirmed. The check is closed without an answer. Ask the clinic.',
};

type CoverageStatus = NonNullable<MyEntry['coverage']>['status'];

const OPEN_QUESTIONS = 'Ask the clinic about anything still open.';

/** A skipped place is not kept until the desk puts it back, and an ended one has nothing left to check or bring. */
export function walkinCoverageText(status: MyEntry['status'], coverage: CoverageStatus): string {
  if (status === 'SKIPPED') return WALKIN_COVERAGE[coverage].replace('You keep your place and can', 'You can');
  if (status === 'REGISTERED' || status === 'WAITING' || status === 'CALLED' || status === 'IN_CONSULTATION') return WALKIN_COVERAGE[coverage];
  const recorded: Partial<Record<CoverageStatus, string>> = {
    VERIFIED: 'the clinic had recorded it as confirmed',
    REJECTED: 'the clinic could not confirm it',
    UNAVAILABLE: 'the clinic could not reach your HMO, so it was not confirmed',
  };
  return `HMO coverage: ${recorded[coverage] ?? 'it was not confirmed'}. ${OPEN_QUESTIONS}`;
}

export const FEE_NOTE = 'Paid at the clinic. Nothing is charged in the app, and the clinic sets the final charge.';
export const PRIVACY_NOTE = 'The clinic sees your name and queue number so it can call you.';
export const LATE_RISK_LABEL = 'I understand the clinic may not be able to see me today.';
export const ALERTS_NOTE = 'Alerts may not arrive while the app is closed. Open the app to check your place.';
export const TURN_BANNER = "It's your turn";
export const TURN_BODY = 'The clinic has called your number. Please go to the clinic staff now.';

/** Why the app cannot register this patient now. A screen, not an error. */
const REFUSAL: Record<string, string> = {
  doctor_not_active: 'This doctor is not taking walk-ins through MediConnect right now.',
  location_not_active: 'This clinic location is not taking walk-ins right now.',
  remote_registration_off: 'This clinic registers walk-ins at the desk. Please ask the clinic when you arrive.',
  mobile_not_verified: 'Verify your mobile number in your contact details first, then try again.',
  queue_not_started: 'The doctor has not checked in yet, so the queue has not started. Try again later today.',
  doctor_unavailable: 'The doctor is not available for walk-ins right now.',
  doctor_checked_out: 'The doctor has checked out for now. The queue is not taking new walk-ins.',
  paused: 'The queue is paused. New walk-ins cannot join right now.',
  closed: 'The queue is closed for today.',
  cutoff_passed: 'The cutoff time for joining today has passed.',
  clinic_closed_today: 'The clinic is closed today.',
  no_walkin_hours_today: 'This doctor has no walk-in hours today.',
};

const FALLBACK_REFUSAL = 'You cannot join this queue right now.';

export function refusalText(reasonCode: string | null | undefined): string {
  return (reasonCode && REFUSAL[reasonCode]) || FALLBACK_REFUSAL;
}

/** The refusal text for a preview that does not allow registration. */
export function previewRefusalText(preview: Pick<JoinPreview, 'remote_refusal_reason_code' | 'state_reason_code' | 'state'>): string {
  return refusalText(preview.remote_refusal_reason_code ?? preview.state_reason_code ?? (preview.state === 'NOT_STARTED' ? 'queue_not_started' : null));
}

export type JoinOutcome =
  /** A full-screen state: nothing the patient can fix on the form. */
  | { kind: 'screen'; title: string; message: string; entryId?: string }
  /** The late-risk checkbox must be ticked first. */
  | { kind: 'late_risk' }
  /** The saved card was refused: it is unchosen and the other ways to pay stay. */
  | { kind: 'card_refused'; message: string }
  /** A short message on the form; the form stays. */
  | { kind: 'message'; message: string };

/** What a failed join shows. Codes follow the POST /walk-ins contract (409 list); unknown codes fall back to a safe line. */
export function joinOutcome(error: unknown): JoinOutcome {
  if (!(error instanceof ApiError)) return { kind: 'message', message: userMessage(error) };
  const card = error.errors.hmo_membership_id?.[0];
  if (card) return { kind: 'card_refused', message: cardRefusedText(card) };
  const reason = error instanceof WalkInError ? error.reasonCode : null;
  switch (error.code) {
    case 'QUEUE_NOT_STARTED':
      return { kind: 'screen', title: 'The queue has not started', message: REFUSAL.queue_not_started };
    case 'REGISTRATION_NOT_ALLOWED':
      return { kind: 'screen', title: 'You cannot join from the app', message: refusalText(reason) };
    case 'QUEUE_CLOSED':
      return { kind: 'screen', title: 'The queue is closed', message: refusalText(reason ?? 'closed') };
    case 'QUEUE_FULL':
      return { kind: 'screen', title: 'The queue is full', message: 'The queue has reached its limit for today. You can ask the clinic when you arrive.' };
    case 'ENTRY_ALREADY_LIVE': {
      const entryId = error.errors.entry_id?.[0];
      return { kind: 'screen', title: 'You are already in this queue', message: 'This person already has a place in line, with the way to pay chosen when it was made. Open it to see where it stands.', entryId };
    }
    case 'DAILY_LIMIT_REACHED':
      return {
        kind: 'screen',
        title: 'Daily limit reached',
        message: reason === 'live_entries_per_patient' ? 'This person already has the most places in line that one person can hold. Leave one first.' : 'You have joined the most queues one account can join today. You can try again tomorrow.',
      };
    case 'LATE_RISK_ACK_REQUIRED':
      return { kind: 'late_risk' };
    case 'CONCURRENT_MODIFICATION':
      return { kind: 'message', message: 'The queue is busy. Try again in a moment.' };
    case 'IDEMPOTENCY_IN_PROGRESS':
      return { kind: 'message', message: 'Your request is still going through. Check "Your walk-in place" on the home tab before you try again.' };
    case 'VALIDATION_FAILED':
      return { kind: 'message', message: 'Some details were not accepted. Check them and try again.' };
    case 'FORBIDDEN':
      return { kind: 'message', message: 'You cannot register this person. Check that you are allowed to manage their care.' };
    case 'RATE_LIMITED':
    case 'DEPENDENCY_UNAVAILABLE':
    case 'SERVER_ERROR':
      return { kind: 'message', message: userMessage(error) };
    default:
      return { kind: 'message', message: 'We could not join the queue. Try again, or ask the clinic when you arrive.' };
  }
}

/** The estimate as a range rounded outward (plan C4: min down to 5, max up to 10), always with the estimate note. Null when the server gives no minutes. */
export function rangeText(estimate: { min_minutes: number | null; max_minutes: number | null } | null | undefined): string | null {
  if (!estimate || estimate.min_minutes === null || estimate.max_minutes === null) return null;
  const min = Math.floor(estimate.min_minutes / 5) * 5;
  const max = Math.max(10, Math.ceil(estimate.max_minutes / 10) * 10);
  return `About ${min} to ${max} min`;
}

type EntryEstimate = NonNullable<MyEntry['estimate']>;

/** The wait lines for an entry that is still in line. Never a promise, and no minutes the server withheld. */
export function waitLines(estimate: EntryEstimate | null | undefined): string[] {
  if (!estimate) return [];
  const lines: string[] = [];
  const range = rangeText(estimate);
  lines.push(range ?? (estimate.wait_status === 'NOT_AVAILABLE_YET' ? 'No estimate yet.' : 'No estimate to show right now.'));
  lines.push(ESTIMATE_NOTE);
  if (estimate.may_not_be_served_today) lines.push(MAY_NOT_BE_SERVED);
  return lines;
}

/** The preview's wait lines before joining. */
export function previewWaitLines(estimate: JoinPreview['estimate']): string[] {
  if (!estimate) return [];
  const lines: string[] = [];
  const range = rangeText(estimate);
  lines.push(range ?? 'No estimate yet.');
  lines.push(ESTIMATE_NOTE);
  if (estimate.may_not_be_served_today) lines.push(MAY_NOT_BE_SERVED);
  return lines;
}

export const STATUS_HEADLINE: Record<MyEntry['status'], string> = {
  REGISTERED: 'You joined the queue',
  WAITING: 'You are in line',
  CALLED: TURN_BANNER,
  IN_CONSULTATION: 'Your consultation is in progress',
  COMPLETED: 'Your visit is complete',
  SKIPPED: 'Your number was skipped',
  NO_SHOW: 'You were marked as not present',
  CANCELLED: 'This place was cancelled',
};

export const STATUS_BODY: Record<MyEntry['status'], string> = {
  REGISTERED: 'You joined from the app. The clinic has not marked you as arrived yet. Tell the desk when you get there.',
  WAITING: 'The clinic will call your number. Stay where you can hear it.',
  CALLED: TURN_BODY,
  IN_CONSULTATION: 'You are with the doctor.',
  COMPLETED: 'Thank you. This queue place is finished.',
  SKIPPED: 'Please see the clinic desk to be put back in line.',
  NO_SHOW: 'You were not there when your number was called. Please see the clinic desk if this is wrong.',
  CANCELLED: 'You are no longer in this queue.',
};

/** Short status words for a list row. */
export const STATUS_SHORT: Record<MyEntry['status'], string> = {
  REGISTERED: 'Joined',
  WAITING: 'In line',
  CALLED: "It's your turn",
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Complete',
  SKIPPED: 'Skipped',
  NO_SHOW: 'Not present',
  CANCELLED: 'Cancelled',
};

/** Text for a failed cancel. */
export function cancelErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'INVALID_STATE_TRANSITION') return 'This place can no longer be cancelled. It has been refreshed.';
    if (error.code === 'CONCURRENT_MODIFICATION') return 'The queue is busy. Try again in a moment.';
    if (error.code === 'NOT_FOUND') return 'This place is no longer available.';
  }
  return userMessage(error);
}
