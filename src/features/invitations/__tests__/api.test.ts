import { api, prepareWrites } from '@/lib/api';
import { acceptInvitation, declineInvitation, fetchInvitations } from '../api';
import { answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn(), POST: jest.fn() }, prepareWrites: jest.fn(async () => undefined) }));

const invitation: Data<'/me/clinic-invitations/{invitationId}/accept', 'post'> = { id: 'i1', clinic: { id: 'c1', name: 'Test Clinic' }, location: null, member_role: 'CLINIC_STAFF', status: 'PENDING', invited_at: '2026-12-22T01:00:00Z', expires_at: '2026-12-29T01:00:00Z' };
const page = (rows: Data<'/me/clinic-invitations'>, page: number) => answered<Data<'/me/clinic-invitations'>>(rows, 200, { page, per_page: 25, total: 30, last_page: 2 });

// The writes start a time-limit timer; fake, so none outlives the run.
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

it('pages the own invitations', async () => {
  jest.mocked(api.GET).mockResolvedValueOnce(page([invitation], 1)).mockResolvedValueOnce(page([], 2));
  await expect(fetchInvitations(1)).resolves.toEqual({ items: [invitation], next: 2 });
  await expect(fetchInvitations(2)).resolves.toEqual({ items: [], next: null });
  expect(jest.mocked(api.GET).mock.calls[0]).toEqual(['/me/clinic-invitations', { params: { query: { page: 1 } } }]);
});

it.each([
  ['accept', acceptInvitation],
  ['decline', declineInvitation],
])('%s posts to the invitation, after the write preparation, with a time limit', async (verb, send) => {
  jest.mocked(api.POST).mockResolvedValue(answered<Data<'/me/clinic-invitations/{invitationId}/accept', 'post'>>(invitation));
  await expect(send('i1')).resolves.toEqual(invitation);
  expect(prepareWrites).toHaveBeenCalled();
  expect(jest.mocked(api.POST).mock.calls[0]).toEqual([`/me/clinic-invitations/{invitationId}/${verb}`, { params: { path: { invitationId: 'i1' } }, signal: expect.any(AbortSignal) }]);
});
