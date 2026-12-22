/**
 * Status wording for a doctor's HMO acceptance. Only a verified, unended row is ever said to be shown to patients, and only
 * with the server's other conditions (active doctor, HMO and plan), which the app cannot see.
 */
import { ApiError } from '@mediconnect/api-client';
import { userMessage } from '@/lib/errors';
import { formatManilaDate } from '@/lib/dates';
import type { Acceptance } from './api';

const WHILE_ACTIVE = 'while your profile, the HMO and the plan are active';

export const day = (date: string) => formatManilaDate(`${date}T12:00:00+08:00`);

export function statusOf(a: Pick<Acceptance, 'verification_status' | 'expired' | 'effective_from'>, today: string): { label: string; text: string; open: boolean } {
  if (a.verification_status === 'REJECTED') return { label: 'Rejected', text: 'Patients do not see it.', open: false };
  if (a.expired || a.verification_status === 'EXPIRED') return { label: 'Ended', text: 'Patients do not see it.', open: false };
  if (a.verification_status !== 'VERIFIED') return { label: 'Waiting for review', text: 'Not verified. Patients do not see it.', open: true };
  if (a.effective_from > today) return { label: 'Verified, not started', text: `Shown to patients from ${day(a.effective_from)}, ${WHILE_ACTIVE}.`, open: true };
  return { label: 'Verified', text: `Shown to patients ${WHILE_ACTIVE}. It does not promise coverage.`, open: true };
}

/** What ending a row does: a row still waiting for review was never shown to anyone. */
export const endQuestion = (a: Pick<Acceptance, 'verification_status' | 'effective_from'>, name: string, today: string) =>
  a.verification_status === 'VERIFIED'
    ? `${a.effective_from > today ? 'Patients will not see' : 'Patients will no longer see'} that you accept ${name} online. To restore it you send it again.`
    : `This withdraws your request for ${name}. Patients do not see it now.`;

export const UNKNOWN_SAVE = 'We do not know whether it was sent. Press "Send for review" again; it is not added twice.';
export const UNKNOWN_END = 'We do not know whether it was ended. The list was read again.';

/** A refusal carries its reason on a field or in the message; both are plain sentences from the server. */
export function refusal(error: unknown): string {
  if (error instanceof ApiError && error.status === 422) return Object.values(error.errors)[0]?.[0] ?? error.message;
  if (error instanceof ApiError && error.status === 409) return error.message;
  return userMessage(error);
}
