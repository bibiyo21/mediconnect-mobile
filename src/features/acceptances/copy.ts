/** Status wording for a doctor's HMO acceptance. Only a verified, started, unended row is ever said to be shown to patients. */
import { ApiError } from '@mediconnect/api-client';
import { userMessage } from '@/lib/errors';
import { formatManilaDate } from '@/lib/dates';
import type { Acceptance } from './api';

export const day = (date: string) => formatManilaDate(`${date}T12:00:00+08:00`);

export function statusOf(a: Pick<Acceptance, 'verification_status' | 'expired' | 'effective_from'>, today: string): { label: string; text: string; open: boolean } {
  if (a.verification_status === 'REJECTED') return { label: 'Rejected', text: 'Patients do not see it.', open: false };
  if (a.expired || a.verification_status === 'EXPIRED') return { label: 'Ended', text: 'Patients do not see it.', open: false };
  if (a.verification_status !== 'VERIFIED') return { label: 'Waiting for review', text: 'Not verified. Patients do not see it.', open: true };
  if (a.effective_from > today) return { label: 'Verified, not started', text: `Patients can see it from ${day(a.effective_from)}.`, open: true };
  return { label: 'Verified', text: 'Patients can see it on your profile. It does not promise coverage.', open: true };
}

export const UNKNOWN_SAVE = 'We do not know whether it was sent. Press "Send for review" again; it is not added twice.';
export const UNKNOWN_END = 'We do not know whether it was ended. The list was read again.';

/** A refusal carries its reason on a field or in the message; both are plain sentences from the server. */
export function refusal(error: unknown): string {
  if (error instanceof ApiError && error.status === 422) return Object.values(error.errors)[0]?.[0] ?? error.message;
  if (error instanceof ApiError && error.status === 409) return error.message;
  return userMessage(error);
}
