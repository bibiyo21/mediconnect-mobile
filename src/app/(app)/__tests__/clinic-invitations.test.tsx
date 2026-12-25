/** Clinic team invitations (HAG-125). Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { View } from 'react-native';
import { fetchMe } from '@/features/auth/api';
import { acceptInvitation, declineInvitation, fetchInvitations, type Invitation } from '@/features/invitations/api';
import ClinicInvitations from '../clinic-invitations';
import { anAccount } from '../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), dismissTo: jest.fn() } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
const mockOffline = { current: false };
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline.current }));
jest.mock('@/features/auth/api', () => ({ fetchMe: jest.fn(), signOut: jest.fn(), noAnswer: jest.requireActual('@/features/auth/api').noAnswer, endLimitedSession: jest.fn() }));
jest.mock('@/features/invitations/api', () => ({ invitationsKey: ['clinic-invitations'], fetchInvitations: jest.fn(), acceptInvitation: jest.fn(), declineInvitation: jest.fn() }));

const invitation = (id: string, extra: Partial<Invitation> = {}): Invitation => ({
  id, clinic: { id: `c-${id}`, name: `Clinic ${id}` }, location: { id: 'l1', name: 'Makati branch' }, member_role: 'CLINIC_STAFF', status: 'PENDING',
  invited_at: '2026-12-20T02:00:00Z', expires_at: '2027-01-03T02:00:00Z', ...extra,
});
const listOf = (...items: Invitation[]) => ({ items, next: null });
const refusal = (status: number, code: string, message: string) => new ApiError(status, { code, message });

const tap = async (name: string | RegExp) => act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
const renderScreen = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: Infinity, networkMode: 'always' } } });
  await render(<QueryClientProvider client={client}><View><ClinicInvitations /></View></QueryClientProvider>);
};

beforeEach(() => {
  jest.resetAllMocks();
  mockOffline.current = false;
  jest.mocked(fetchMe).mockResolvedValue(anAccount({ roles: ['PATIENT'] }));
});
afterEach(async () => { await cleanup(); });

it('shows the clinic, place, role, end date and what the role allows before Accept', async () => {
  jest.mocked(fetchInvitations).mockResolvedValue(listOf(invitation('a'), invitation('b', { member_role: 'CLINIC_MANAGER', location: null })));
  await renderScreen();
  expect(await screen.findByText('Clinic a')).toBeTruthy();
  expect(screen.getByText('Where: Makati branch')).toBeTruthy();
  expect(screen.getByText('Where: every location of this clinic')).toBeTruthy();
  expect(screen.getByText('Role: Clinic staff (front desk)')).toBeTruthy();
  expect(screen.getByText('Role: Clinic manager')).toBeTruthy();
  expect(screen.getAllByText(/^Open until .*2027/)).toHaveLength(2);
  expect(screen.getByText('You can see the clinic’s appointments, check patients in, propose a new time, mark visits completed or missed, check HMO coverage and record HMO payments.')).toBeTruthy();
  expect(screen.getByText('You can manage the clinic’s team, opening hours, doctors and schedules, its HMO accreditation and appointments, and see its reports and payments.')).toBeTruthy();
  // Only the manager must set up two-step sign-in.
  expect(screen.getAllByText(/two-step sign-in/)).toHaveLength(1);
  expect(screen.getAllByText(/clinic console/).length).toBeGreaterThan(0);
});

it('shows loading, then the empty state', async () => {
  jest.mocked(fetchInvitations).mockReturnValue(new Promise(() => undefined));
  await renderScreen();
  expect(screen.getByText('Loading your invitations')).toBeTruthy();
  await cleanup();
  jest.mocked(fetchInvitations).mockResolvedValue(listOf());
  await renderScreen();
  expect(await screen.findByText(/You have no open invitations/)).toBeTruthy();
});

it('a failed load can be retried', async () => {
  jest.mocked(fetchInvitations).mockRejectedValueOnce(refusal(500, 'SERVER_ERROR', 'x')).mockResolvedValue(listOf(invitation('a')));
  await renderScreen();
  expect(await screen.findByText('Something went wrong on our side. Please try again.')).toBeTruthy();
  await tap('Try again');
  expect(await screen.findByText('Clinic a')).toBeTruthy();
});

it('offline: says so and offers no answer to send', async () => {
  mockOffline.current = true;
  jest.mocked(fetchInvitations).mockResolvedValue(listOf(invitation('a')));
  await renderScreen();
  expect(await screen.findByText('You are offline. This may be out of date.')).toBeTruthy();
  await tap('Accept invitation: Clinic a');
  await tap('Decline: Clinic a');
  expect(acceptInvitation).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /^Yes, decline/ })).toBeNull();
});

it('accept: pending on the pressed button only, no early success, then the roles are read again', async () => {
  let answer: (value: Invitation) => void = () => undefined;
  jest.mocked(acceptInvitation).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  jest.mocked(fetchInvitations).mockResolvedValueOnce(listOf(invitation('a'), invitation('b'))).mockResolvedValue(listOf(invitation('b')));
  await renderScreen();
  await screen.findByText('Clinic a');
  await waitFor(() => expect(fetchMe).toHaveBeenCalledTimes(1));
  await tap('Accept invitation: Clinic a');
  await tap('Accept invitation: Clinic a');
  await tap('Accept invitation: Clinic b');
  expect(acceptInvitation).toHaveBeenCalledTimes(1);
  expect(jest.mocked(acceptInvitation).mock.calls[0][0]).toBe('a');
  expect(screen.getByRole('button', { name: 'Accept invitation: Clinic a' }).props.accessibilityState).toEqual({ disabled: true, busy: true });
  expect(screen.getByRole('button', { name: 'Accept invitation: Clinic b' }).props.accessibilityState).toEqual({ disabled: true, busy: false });
  expect(screen.queryByText(/You accepted/)).toBeNull();
  await act(async () => answer(invitation('a', { status: 'ACCEPTED' })));
  expect(await screen.findByText(/You accepted\. You are now clinic staff at Clinic a\./)).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('Clinic a')).toBeNull());
  await waitFor(() => expect(fetchMe).toHaveBeenCalledTimes(2));
});

it('the role said after Accept is the one the server answered, not the one listed (B-1)', async () => {
  jest.mocked(fetchInvitations).mockResolvedValueOnce(listOf(invitation('a', { member_role: 'CLINIC_MANAGER' }))).mockResolvedValue(listOf());
  jest.mocked(acceptInvitation).mockResolvedValue(invitation('a', { status: 'ACCEPTED', member_role: 'CLINIC_STAFF' }));
  await renderScreen();
  await screen.findByText('Clinic a');
  await tap('Accept invitation: Clinic a');
  expect(await screen.findByText(/You accepted\. You are now clinic staff at Clinic a\./)).toBeTruthy();
  expect(screen.queryByText(/set it up there now/)).toBeNull();
});

it('a manager is reminded of two-step sign-in after Accept', async () => {
  jest.mocked(fetchInvitations).mockResolvedValueOnce(listOf(invitation('a', { member_role: 'CLINIC_MANAGER' }))).mockResolvedValue(listOf());
  jest.mocked(acceptInvitation).mockResolvedValue(invitation('a', { status: 'ACCEPTED', member_role: 'CLINIC_MANAGER' }));
  await renderScreen();
  await screen.findByText('Clinic a');
  await tap('Accept invitation: Clinic a');
  expect(await screen.findByText(/You accepted\. You are now a clinic manager.*set it up there now/)).toBeTruthy();
});

it('decline asks first, then says it was declined', async () => {
  jest.mocked(fetchInvitations).mockResolvedValueOnce(listOf(invitation('a'))).mockResolvedValue(listOf());
  jest.mocked(declineInvitation).mockResolvedValue(invitation('a', { status: 'DECLINED' }));
  await renderScreen();
  await screen.findByText('Clinic a');
  await tap('Decline: Clinic a');
  expect(declineInvitation).not.toHaveBeenCalled();
  await tap('Keep invitation: Clinic a');
  await tap('Decline: Clinic a');
  await tap('Yes, decline: Clinic a');
  expect(jest.mocked(declineInvitation).mock.calls[0][0]).toBe('a');
  expect(await screen.findByText('You declined the invitation from Clinic a.')).toBeTruthy();
});

it.each([
  [409, 'INVALID_STATE_TRANSITION', 'The invitation from Clinic a is no longer open. If you accepted it earlier, you are already on the team.'],
  [404, 'NOT_FOUND', 'We could not find the invitation from Clinic a. It may have been withdrawn.'],
])('a %i is explained and the list is read again', async (status, code, message) => {
  jest.mocked(fetchInvitations).mockResolvedValueOnce(listOf(invitation('a'))).mockResolvedValue(listOf());
  jest.mocked(acceptInvitation).mockRejectedValue(refusal(status, code, 'x'));
  await renderScreen();
  await screen.findByText('Clinic a');
  await tap('Accept invitation: Clinic a');
  expect(await screen.findByText(message)).toBeTruthy();
  await waitFor(() => expect(fetchInvitations).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: 'Accept invitation: Clinic a' })).toBeNull();
});

it.each([
  ['accepted', 'Accept invitation: Clinic a'],
  ['declined', 'Yes, decline: Clinic a'],
])('a lost answer claims nothing about being %s: the list is read again and the press can be repeated', async (word, button) => {
  jest.mocked(fetchInvitations).mockResolvedValue(listOf(invitation('a')));
  const send = word === 'accepted' ? acceptInvitation : declineInvitation;
  jest.mocked(send).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(invitation('a'));
  await renderScreen();
  await screen.findByText('Clinic a');
  if (word === 'declined') await tap('Decline: Clinic a');
  await tap(button);
  expect(await screen.findByText(`We did not get an answer, so we do not know whether the invitation from Clinic a was ${word}. If it is still listed after the reload, you can try again.`)).toBeTruthy();
  await waitFor(() => expect(fetchInvitations).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/You accepted|You declined/)).toBeNull();
  if (word === 'declined') await tap('Decline: Clinic a');
  await tap(button);
  expect(send).toHaveBeenCalledTimes(2);
});

it('shows more on a long list', async () => {
  jest.mocked(fetchInvitations).mockImplementation(async (page) => (page === 1 ? { items: [invitation('a')], next: 2 } : listOf(invitation('b'))));
  await renderScreen();
  await screen.findByText('Clinic a');
  await tap('Show more');
  expect(await screen.findByText('Clinic b')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
});
