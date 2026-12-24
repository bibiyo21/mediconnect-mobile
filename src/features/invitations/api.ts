/** Invitations to a clinic's team, as the invited person sees them (/me/clinic-invitations, HAG-125). */
import { unwrap, type components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';
import { timeoutSignal } from '@/lib/config';

export type Invitation = components['schemas']['MyClinicInvitationResource'];
export type InvitationPage = { items: Invitation[]; /** Page number, or null on the last page. */ next: number | null };

export const invitationsKey = ['clinic-invitations'] as const;

export async function fetchInvitations(page: number): Promise<InvitationPage> {
  const result = await api.GET('/me/clinic-invitations', { params: { query: { page } } });
  const items = unwrap(result);
  const meta = result.data?.meta;
  return { items, next: typeof meta === 'object' && meta.page < meta.last_page ? meta.page + 1 : null };
}

export async function acceptInvitation(invitationId: string): Promise<Invitation> {
  const signal = timeoutSignal();
  await prepareWrites(signal);
  return unwrap(await api.POST('/me/clinic-invitations/{invitationId}/accept', { params: { path: { invitationId } }, signal }));
}

export async function declineInvitation(invitationId: string): Promise<Invitation> {
  const signal = timeoutSignal();
  await prepareWrites(signal);
  return unwrap(await api.POST('/me/clinic-invitations/{invitationId}/decline', { params: { path: { invitationId } }, signal }));
}
