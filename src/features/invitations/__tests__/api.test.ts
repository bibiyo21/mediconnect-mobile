import { api, prepareWrites } from '@/lib/api';
import { acceptInvitation, declineInvitation, fetchInvitations } from '../api';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn(), POST: jest.fn() }, prepareWrites: jest.fn(async () => undefined) }));

const ok = (data: unknown, meta: unknown = '') => ({ data: { success: true, data, meta }, response: { ok: true, status: 200 } });

// The writes start a time-limit timer; fake, so none outlives the run.
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

it('pages the own invitations', async () => {
  jest.mocked(api.GET).mockResolvedValueOnce(ok(['x'], { page: 1, per_page: 25, total: 30, last_page: 2 }) as never).mockResolvedValueOnce(ok([], { page: 2, per_page: 25, total: 30, last_page: 2 }) as never);
  await expect(fetchInvitations(1)).resolves.toEqual({ items: ['x'], next: 2 });
  await expect(fetchInvitations(2)).resolves.toEqual({ items: [], next: null });
  expect(jest.mocked(api.GET).mock.calls[0]).toEqual(['/me/clinic-invitations', { params: { query: { page: 1 } } }]);
});

it.each([
  ['accept', acceptInvitation],
  ['decline', declineInvitation],
])('%s posts to the invitation, after the write preparation, with a time limit', async (verb, send) => {
  jest.mocked(api.POST).mockResolvedValue(ok({ id: 'i1' }) as never);
  await expect(send('i1')).resolves.toEqual({ id: 'i1' });
  expect(prepareWrites).toHaveBeenCalled();
  expect(jest.mocked(api.POST).mock.calls[0]).toEqual([`/me/clinic-invitations/{invitationId}/${verb}`, { params: { path: { invitationId: 'i1' } }, signal: expect.any(AbortSignal) }]);
});
