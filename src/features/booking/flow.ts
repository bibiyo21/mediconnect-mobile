/** Pure rules of the booking steps: retry keys, refusals, which HMO cards may be chosen, and the wording. */
import { ApiError } from '@mediconnect/api-client';
import type { Membership } from '@/features/hmo/api';

export const HOLD_ENDED = 'Your hold on this time has ended. Please choose a time again.';
export const UNKNOWN_HOLD = 'We do not know whether the time was held. Press "Try again"; it will not hold it twice.';
export const CHECK_FIRST = 'Before booking again, check My visits, or ask the clinic.';
export const COVERAGE_PENDING =
  'Your visit is confirmed. Your HMO coverage is not confirmed yet: the clinic checks it before or at the visit. Bring your HMO card, because the clinic sees only its last 4 characters here.';
export const COVERAGE_BEFORE_BOOKING =
  'If you book with an HMO card, your visit is confirmed at once, but your coverage is not: the clinic checks it before or at the visit. Booking is refused if the card, doctor or clinic cannot be used for that HMO.';
export const PAYMENT_NEEDED =
  'You do not have a visit yet: it is not confirmed until you pay. This app cannot take payment yet, and nothing was charged. It is listed in My visits. Pay on the MediConnect website (online payment may not work yet), or contact the clinic.';

/**
 * Whether a retry must reuse the Idempotency-Key: the outcome is unknown (network, 5xx), the server released the key
 * (busy), or it answered before looking at the key (401, 419, 429). Any other answer is replayed for 48 hours.
 */
export function keepsKey(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status >= 500 || [401, 419, 429].includes(error.status) || error.code === 'CONCURRENT_MODIFICATION' || error.code === 'IDEMPOTENCY_IN_PROGRESS';
}

/** The request may still have done its work, or be doing it now. */
export const inDoubt = (error: unknown) => !(error instanceof ApiError) || error.status >= 500 || error.code === 'IDEMPOTENCY_IN_PROGRESS';

/** A 422 names the reason on a field; show that rather than the generic message. */
export const refusalText = (error: ApiError) => Object.values(error.errors)[0]?.[0] ?? error.message;

/** Why a saved card cannot be chosen for a visit on `date` (YYYY-MM-DD); null when it may be. The server checks again. */
export function cardBlocked(card: Membership, date: string): string | null {
  if (!card.hmo) {
    if (card.submission?.status === 'REJECTED') return 'its HMO is not on our list';
    // Decided, yet still under the submission: the same card is already saved under the listed HMO.
    return card.submission?.pending_review === false ? 'it is already saved under the listed HMO' : 'its HMO is not on our list yet';
  }
  if (!card.hmo.listed) return 'its HMO is not listed at the moment';
  if (card.hmo.regulator_not_listed) return 'the official regulator does not list this HMO at the moment';
  if (card.valid_from && card.valid_from > date) return 'it is not valid yet on that date';
  if (card.valid_until && card.valid_until < date) return 'it has expired by that date';
  return null;
}

/** A replayed answer can name a reservation end that has passed. */
export function reservedText(until: string | null, at: string, now: number = Date.now()): string {
  if (!until) return '';
  return Date.parse(until) > now ? ` The time is reserved until ${at}, then it is released.` : ` The reservation ended at ${at}, so the time is being released.`;
}

/** Visits still ahead of the patient: what to show before booking the same doctor again. */
export const stillAhead = <T extends { status: string; doctor: { id: string } }>(visits: T[], doctorId: string) =>
  visits.filter((v) => v.doctor.id === doctorId && !['CANCELLED', 'EXPIRED', 'NO_SHOW', 'COMPLETED'].includes(v.status));

/** Whole seconds left on a hold, never below zero. */
export const secondsLeft = (expiresAt: string, now: number) => Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));

export const countdownText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
