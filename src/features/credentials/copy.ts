/** What the licence documents screen says, and how it reads the server's answers. */
import { ApiError } from '@mediconnect/api-client';
import type { MyDoctorProfile } from '@/features/doctors/api';
import { userMessage } from '@/lib/errors';
import type { Credential, CredentialType } from './api';

export const TYPES: readonly { value: CredentialType; label: string }[] = [
  { value: 'PRC_ID', label: 'PRC ID' },
  { value: 'SPECIALTY_BOARD', label: 'Specialty board certificate' },
  { value: 'DIPLOMA', label: 'Medical diploma' },
  { value: 'OTHER', label: 'Other document' },
];

export const typeLabel = (type: CredentialType) => TYPES.find((t) => t.value === type)?.label ?? 'Document';

/** The server's count limit (config mediconnect.credentials.max_per_doctor). */
export const MAX_DOCUMENTS = 10;

export const SCAN_TEXT: Record<Credential['scan_status'], string> = {
  PENDING_SCAN: 'Security check: waiting. This usually takes a few minutes.',
  CLEAN: 'Security check: passed.',
  QUARANTINED: 'Security check: refused, malware was found. The file was deleted.',
  SCAN_FAILED: 'Security check: could not be completed.',
};

const SCAN_ADVICE: Partial<Record<Credential['scan_status'], { remove: string; send: string }>> = {
  QUARANTINED: { remove: 'Remove this entry and send a clean copy.', send: 'Send a clean copy.' },
  SCAN_FAILED: { remove: 'Remove it and send the file again.', send: 'Send the file again.' },
};

export const REVIEW_TEXT: Record<Credential['status'], string> = {
  SUBMITTED: 'Review: not reviewed yet',
  ACCEPTED: 'Review: accepted',
  REJECTED: 'Review: rejected',
};

/** The states in which the server lets a doctor add, and remove or submit (CredentialDocuments, OnboardingStatus). */
export const canAdd = (status: MyDoctorProfile['onboarding_status']) => status === 'REGISTERED' || status === 'REJECTED' || status === 'DOCUMENTS_SUBMITTED';
export const canChange = (status: MyDoctorProfile['onboarding_status']) => status === 'REGISTERED' || status === 'REJECTED';

/** The security result, with only the advice the server lets the doctor follow in this state. */
export function scanText(scan: Credential['scan_status'], status: MyDoctorProfile['onboarding_status'], removable: boolean): string {
  const advice = SCAN_ADVICE[scan];
  if (!advice || (!removable && !canAdd(status))) return SCAN_TEXT[scan];
  if (removable) return `${SCAN_TEXT[scan]} ${advice.remove}`;
  return `${SCAN_TEXT[scan]} ${advice.send}${canChange(status) ? '' : ' This entry stays until the review is finished.'}`;
}

export const fullText = (status: MyDoctorProfile['onboarding_status']) =>
  `You can keep up to ${MAX_DOCUMENTS} documents. ${canChange(status) ? 'Remove one first.' : 'You cannot add more until the review is finished.'}`;

/** The three things POST /doctors/me/submit-for-review asks for (SubmitForReviewController). */
export function requirements(profile: MyDoctorProfile, documents: Credential[]): { label: string; met: boolean }[] {
  return [
    { label: 'PRC licence number saved', met: profile.prc_license_number_masked !== null },
    { label: 'PRC ID that passed the security check', met: documents.some((d) => d.credential_type === 'PRC_ID' && d.scan_status === 'CLEAN') },
    { label: 'No document still being checked', met: !documents.some((d) => d.scan_status === 'PENDING_SCAN') },
  ];
}

export const LOCKED = 'Your profile is under review or already verified, so documents cannot be changed.';

/** Why the server said no, in the doctor's words. */
export function refusal(error: unknown): string {
  if (!(error instanceof ApiError)) return userMessage(error);
  // A web server in front of the API may cut off a large body before the API sees it.
  if (error.status === 413) return 'This file is too large. The limit is 10 MB.';
  if (error.status === 422) return [...new Set(Object.values(error.errors).flat())].join(' ') || error.message;
  if (error.code === 'RATE_LIMITED') return 'You have sent too many files. Try again in an hour.';
  if (error.status === 404) return 'That document is no longer in your list.';
  return userMessage(error);
}

export const UPLOADED = 'Uploaded. It is now being checked for malware.';
export const ARRIVED = 'Your earlier try arrived. The document is in the list.';
export const UNKNOWN_UPLOAD = 'We got no answer, so we do not know if it arrived. Press “Upload document” again: we check your list first, so it is not sent twice.';
export const NOT_READ = 'We could not read your list, so nothing was sent. Try again.';
export const REMOVED = 'The document was removed.';
export const UNKNOWN_REMOVE = 'We got no answer and the document is still in the list. Try again.';
export const SUBMITTED = 'Sent for review. You will be notified of the result.';
export const UNKNOWN_SUBMIT = 'We got no answer, so we do not know if it was sent. Press “Submit for review” again: we check your profile first.';
export const PROFILE_NOT_READ = 'We could not check your profile, so nothing was sent. Try again.';
export const CANNOT_SUBMIT = 'Your profile cannot be submitted right now.';
export const NOT_OPENED = 'We could not open the file. Try again.';
/** Web: a blocked pop-up cannot be told from an opened one. */
export const IF_NOTHING_OPENED = 'If nothing opened, allow pop-ups for this site and press “Open” again.';
export const OPENS_IN_BROWSER = 'Opens in your browser, which may save a copy on this device.';
export const FILE_GONE = 'The chosen file is no longer on this device. Choose it again.';
