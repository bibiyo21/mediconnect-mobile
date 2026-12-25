/** The doctor's own licence documents and the submit for review (api-specification.md, Doctors). */
import { unwrap, type components } from '@mediconnect/api-client';
import type { MyDoctorProfile } from '@/features/doctors/api';
import { api, prepareWrites, session } from '@/lib/api';
import { timeoutSignal } from '@/lib/config';
import { signInChanged } from '@/lib/session';
import { formPart, type PickedFile } from './files';

export type Credential = components['schemas']['CredentialResource'];
export type CredentialType = components['schemas']['CredentialType'];

export const credentialsKey = ['doctor-credentials'] as const;

/**
 * A phone's fetch has no time limit of its own. At least two minutes, and longer for a large file, down to
 * 25 kB a second (verify-phone20 V-4): 10 MB gets about seven minutes.
 */
const uploadLimit = (bytes: number) => Math.max(120_000, Math.ceil(bytes / 25));

export async function fetchCredentials(): Promise<Credential[]> {
  return unwrap(await api.GET('/doctors/me/credentials'));
}

/** `epoch`: the sign-in that chose the file. A file is never sent under a later one. */
export async function uploadCredential(type: CredentialType, file: PickedFile, expiresOn: string, epoch: number): Promise<Credential> {
  await prepareWrites();
  if (session.epoch !== epoch) throw signInChanged();
  const form = new FormData();
  form.append('credential_type', type);
  if (file.web) form.append('file', file.web, file.name);
  else form.append('file', formPart(file));
  if (expiresOn) form.append('expires_on', expiresOn);
  // The contract types `file` as a string; the body that is sent is the form.
  return unwrap(await api.POST('/doctors/me/credentials', { body: { credential_type: type, file: '' }, bodySerializer: () => form, signal: timeoutSignal(uploadLimit(file.size)) }));
}

export async function removeCredential(id: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.DELETE('/doctors/me/credentials/{credentialId}', { params: { path: { credentialId: id } } }));
}

/** A link valid for a few minutes, so it is asked for at each press and never kept. */
export async function fetchDownloadUrl(id: string): Promise<{ url: string; expires_at: string }> {
  return unwrap(await api.GET('/doctors/me/credentials/{credentialId}/download-url', { params: { path: { credentialId: id } } }));
}

export async function submitForReview(): Promise<MyDoctorProfile> {
  await prepareWrites();
  return unwrap(await api.POST('/doctors/me/submit-for-review'));
}
