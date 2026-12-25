/** The doctor answers bookings that wait (booking fees increment 19). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import { WaitingRequests } from '@/features/appointments/WaitingRequests';
import { WalkInError } from '@/features/walkins/api';
import { anAppointment } from '../../../../../testing/contract';

let mockOffline = false;
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline }));
jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: () => false }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchWaiting: jest.fn(), fetchVisit: jest.fn(), answerBooking: jest.fn() }));

const mocked = jest.mocked(api);
const waiting = anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', due_at_clinic: { amount: 65000, currency: 'PHP' } });
const answerable = { ...waiting, allowed_actions: ['approve' as const, 'decline' as const] };

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp) => {
  await act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
  await settle();
};
const see = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull();
let client: QueryClient;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><WaitingRequests /></View></QueryClientProvider>);
  await settle();
}
const open = () => tap('Answer request MC-TEST');

beforeEach(() => {
  jest.resetAllMocks();
  mockOffline = false;
  mocked.fetchWaiting.mockResolvedValue({ items: [waiting], next: null });
  mocked.fetchVisit.mockResolvedValue(answerable);
});
afterEach(async () => {
  await cleanup();
  client.clear();
});

it('lists what waits, with its deadline, and reads one only when opened', async () => {
  await show();
  see('Waiting for your answer (1)');
  see(/Answer by 14 January 2030, 11:00 AM/);
  see('To pay at the clinic: ₱650.00');
  expect(mocked.fetchVisit).not.toHaveBeenCalled();
  noButton('Approve');
});

it('shows nothing when nothing waits', async () => {
  mocked.fetchWaiting.mockResolvedValue({ items: [anAppointment()], next: null });
  await show();
  expect(screen.queryByText(/Waiting for your answer/)).toBeNull();
});

it('a failed list can be retried', async () => {
  mocked.fetchWaiting.mockRejectedValueOnce(new TypeError('network'));
  await show();
  see('We could not load the booking requests.');
  await tap('Load requests again');
  see('Waiting for your answer (1)');
});

it('offers an answer only when the server does', async () => {
  mocked.fetchVisit.mockResolvedValue({ ...waiting, allowed_actions: [] });
  await show();
  await open();
  see('You cannot answer this request here. The clinic can.');
  noButton('Approve');
  noButton('Decline');
});

it('a request answered meanwhile is not said to be for the clinic to answer', async () => {
  mocked.fetchVisit.mockResolvedValue({ ...waiting, status: 'CONFIRMED', allowed_actions: [] });
  await show();
  await open();
  see('You cannot answer this request here. It may already be answered.');
});

it('approves once, and only claims it after the server answers', async () => {
  let done!: () => void;
  mocked.answerBooking.mockReturnValueOnce(new Promise((resolve) => { done = () => resolve(); }));
  await show();
  await open();
  await tap('Approve');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Approve' })); });
  expect(mocked.answerBooking).toHaveBeenCalledTimes(1);
  expect(mocked.answerBooking).toHaveBeenCalledWith('ap1', 'approve', expect.any(String));
  expect(screen.queryByText(/You approved/)).toBeNull();
  mocked.fetchWaiting.mockResolvedValue({ items: [], next: null });
  await act(async () => done());
  await settle();
  see('You approved the visit. The patient is told.');
});

it('declines only after a second press', async () => {
  mocked.answerBooking.mockResolvedValue();
  await show();
  await open();
  await tap('Decline');
  expect(mocked.answerBooking).not.toHaveBeenCalled();
  see(/Decline this request\?/);
  await tap('Yes, decline it');
  expect(mocked.answerBooking).toHaveBeenCalledWith('ap1', 'decline', expect.any(String));
  see('You declined the request. The time is released and the patient is told.');
});

it('a request answered elsewhere says so and changes nothing', async () => {
  mocked.answerBooking.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'not_waiting_approval', errors: { current_status: ['CANCELLED'] } }));
  await show();
  await open();
  mocked.fetchWaiting.mockResolvedValue({ items: [], next: null });
  await tap('Approve');
  see('This request was already answered or cancelled, so nothing changed. It is now: Cancelled.');
});

it('a passed deadline is said', async () => {
  mocked.answerBooking.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'approval_deadline_passed' }));
  await show();
  await open();
  await tap('Approve');
  see('The time to answer this request has passed, so nothing changed.');
});

it('an unanswered press keeps its key and blocks the other answer', async () => {
  mocked.answerBooking.mockRejectedValueOnce(new TypeError('network')).mockResolvedValue();
  await show();
  await open();
  await tap('Approve');
  see(/We do not know whether your answer was received/);
  noButton('Decline');
  await tap('Approve');
  expect(mocked.answerBooking.mock.calls[1][2]).toBe(mocked.answerBooking.mock.calls[0][2]);
});

it('cannot answer offline', async () => {
  mockOffline = true;
  await show();
  await open();
  expect(screen.getByRole('button', { name: 'Approve' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Decline' }).props.accessibilityState.disabled).toBe(true);
});

it('says so when the open request leaves the list after an unanswered press', async () => {
  mocked.answerBooking.mockImplementation(async () => {
    // The server did process it: the next list no longer holds it.
    mocked.fetchWaiting.mockResolvedValue({ items: [], next: null });
    throw new TypeError('Network request failed');
  });
  await show();
  await open();
  await tap('Approve');
  await screen.findByText(/The request you had open is no longer waiting/);
});

it('a paid request says so, and that declining or not answering returns all the money', async () => {
  const paid = { ...waiting, due_at_clinic: { amount: 45000, currency: 'PHP' }, paid_online: { amount: 20000, currency: 'PHP' } };
  mocked.fetchWaiting.mockResolvedValue({ items: [paid], next: null });
  mocked.fetchVisit.mockResolvedValue({ ...paid, allowed_actions: ['approve', 'decline'] });
  await show();
  see('Paid online: ₱200.00');
  see('The patient has paid online. If you decline or do not answer in time, all the money they paid is returned.');
  await open();
  await tap('Decline');
  see('Decline this request? The time is released, all the money the patient paid online is returned, and the patient is told. This cannot be undone.');
});

it('says nothing about a payment the server does not show', async () => {
  mocked.fetchWaiting.mockResolvedValue({ items: [{ ...waiting, paid_online: null }], next: null });
  await show();
  expect(screen.queryByText(/paid online/i)).toBeNull();
});
