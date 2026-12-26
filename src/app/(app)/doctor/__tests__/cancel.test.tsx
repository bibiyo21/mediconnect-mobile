/** A doctor cancels a visit of their own patient (booking fees wording 4, last part). Synthetic data only. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import DoctorAppointments from '@/app/(app)/doctor/appointments';
import * as api from '@/features/appointments/api';
import { WalkInError } from '@/features/walkins/api';
import { anAppointment, type Data } from '../../../../../testing/contract';

let mockOffline = false;
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline }));
jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: () => false }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/appointments/WaitingRequests', () => ({ WaitingRequests: () => null }));
jest.mock('@/components/ui/OfflineBanner', () => ({ OfflineBanner: () => null }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchDoctorAppointments: jest.fn(), fetchVisit: jest.fn(), cancelVisit: jest.fn() }));

type Detail = Data<'/appointments/{id}'>;
const mocked = jest.mocked(api);
const visit = anAppointment();
const offered = anAppointment({ allowed_actions: ['cancel'] });
const cancelled = anAppointment({ status: 'CANCELLED' });
const REFUND = 'If the patient paid online, a refund request goes to MediConnect Finance.';
const BODY = /^The visit of Ana Reyes on 15 January 2030, 9:00 AM \(Philippine time\) is cancelled and the time is released\. This cannot be undone\.$/;
const UNKNOWN = 'We do not know whether the cancellation went through. Press "Cancel visit" again; it will not cancel twice.';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tap = async (name: string | RegExp) => {
  await act(async () => { fireEvent.press(button(name)); });
  await settle();
};
const see = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
const no = (text: string | RegExp) => expect(screen.queryByText(text)).toBeNull();
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull();
const reason = (name: string) => act(async () => { fireEvent.press(screen.getByRole('radio', { name })); });
let client: QueryClient;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><DoctorAppointments /></QueryClientProvider>);
  await settle();
}
const options = () => tap('Visit options MC-TEST');
/** The list and the single read, as the server answers them. */
const answers = (detail: Detail, row: Detail = visit) => {
  mocked.fetchDoctorAppointments.mockResolvedValue({ items: [row], next: null });
  mocked.fetchVisit.mockResolvedValue(detail);
};
const ask = async () => {
  await show();
  await options();
  await tap('Cancel visit');
  see('Cancel this visit?');
};

beforeEach(() => {
  jest.resetAllMocks();
  mockOffline = false;
  answers(offered);
  mocked.cancelVisit.mockResolvedValue();
});
afterEach(async () => {
  await cleanup();
  client.clear();
  onlineManager.setOnline(true);
});

it('reads a visit only when its options are opened, and offers cancel only when the server does', async () => {
  answers(visit);
  await show();
  expect(mocked.fetchVisit).not.toHaveBeenCalled();
  noButton('Cancel visit');
  await options();
  see('You cannot cancel this visit here.');
  noButton('Cancel visit');
  await tap('Close options');
  no('You cannot cancel this visit here.');
});

it.each(['CANCELLED', 'PENDING_CONFIRMATION', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'] as const)('has no options on a %s row', async (status) => {
  answers(offered, anAppointment({ status }));
  await show();
  noButton('Visit options MC-TEST');
});

it('asks with the name and time, gives the doctor three reasons and no default', async () => {
  await ask();
  see(BODY);
  no(/propose a new time/i);
  see(REFUND);
  expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['The doctor is not available', 'The clinic is closed', 'Other reason']);
  expect(screen.getAllByRole('radio').some((r) => r.props.accessibilityState.checked)).toBe(false);
  await tap('Cancel visit');
  see('Choose a reason.');
  expect(mocked.cancelVisit).not.toHaveBeenCalled();
  await tap('Keep visit');
  no('Cancel this visit?');
  expect(button('Cancel visit')).toBeTruthy();
});

it.each([
  ['HMO', anAppointment({ allowed_actions: ['cancel'], payer_type: 'HMO' })],
  ['free', anAppointment({ allowed_actions: ['cancel'], fee: { amount: 0, currency: 'PHP' } })],
  ['paid at the clinic', anAppointment({ allowed_actions: ['cancel'], due_at_clinic: { amount: 65000, currency: 'PHP' } })],
])('says nothing about money for a %s visit', async (_name, detail) => {
  answers(detail);
  await ask();
  no(/paid online|refund/i);
});

it('a reservation fee paid online, seen without the right to payments, still gets the refund line', async () => {
  answers(anAppointment({ allowed_actions: ['cancel'], due_at_clinic: { amount: 45000, currency: 'PHP' }, paid_online: null }));
  await ask();
  see(REFUND);
});

it('says that an open proposal of a new time is closed by the cancel', async () => {
  const LINE = 'A new time was proposed for this visit. Cancelling closes that proposal.';
  answers(anAppointment({ allowed_actions: ['cancel'], has_open_reschedule_proposal: true }));
  await ask();
  see(LINE);
});

it('an online visit can be cancelled the same way', async () => {
  const online = anAppointment({ allowed_actions: ['cancel'], consultation_type: 'ONLINE', location: null });
  answers(online, online);
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  expect(mocked.cancelVisit).toHaveBeenCalledWith('ap1', { reason: 'OTHER' }, expect.any(String));
});

it('leaves the doctor\'s own visit as a patient to the patient part', async () => {
  answers(anAppointment({ allowed_actions: ['cancel'], cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null } }));
  await show();
  await options();
  see('This is your own visit, or that of someone you act for. Cancel it in the patient part of the app.');
  noButton('Cancel visit');
});

it('sends one request for a double press, claims nothing early, then says it is cancelled', async () => {
  let done!: () => void;
  mocked.cancelVisit.mockReturnValueOnce(new Promise((resolve) => { done = () => resolve(); }));
  await ask();
  await reason('The doctor is not available');
  await tap('Cancel visit');
  await act(async () => { fireEvent.press(button('Cancel visit')); });
  expect(mocked.cancelVisit).toHaveBeenCalledTimes(1);
  expect(mocked.cancelVisit).toHaveBeenCalledWith('ap1', { reason: 'DOCTOR_UNAVAILABLE' }, expect.any(String));
  expect(button('Cancel visit').props.accessibilityState.busy).toBe(true);
  no('The visit is cancelled.');
  answers(cancelled, cancelled);
  await act(async () => done());
  await settle();
  see('The visit is cancelled.');
  noButton('Visit options MC-TEST');
});

it('a lost answer reads the visit first, and a cancel that did happen is said', async () => {
  mocked.cancelVisit.mockImplementation(async () => {
    answers(cancelled, cancelled);
    throw new TypeError('network');
  });
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see('The visit is cancelled.');
  expect(mocked.cancelVisit).toHaveBeenCalledTimes(1);
});

it('a lost answer on a visit still booked keeps the key and locks the reason', async () => {
  mocked.cancelVisit.mockRejectedValueOnce(new TypeError('network'));
  await ask();
  await reason('The clinic is closed');
  await tap('Cancel visit');
  see(UNKNOWN);
  no('The visit is cancelled.');
  noButton('Keep visit');
  expect(screen.getByRole('radio', { name: 'Other reason' }).props.accessibilityState.disabled).toBe(true);
  await tap('Cancel visit');
  expect(mocked.cancelVisit.mock.calls[1]).toEqual(mocked.cancelVisit.mock.calls[0]);
  see('The visit is cancelled.');
});

it('a lost answer with a failed read does not say either way, and "Check this visit" reads again', async () => {
  mocked.cancelVisit.mockImplementation(async () => {
    mocked.fetchVisit.mockRejectedValue(new TypeError('network'));
    throw new TypeError('network');
  });
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see('We could not check this visit. It may or may not be cancelled. Try again.');
  mocked.fetchVisit.mockResolvedValue(offered);
  await tap('Check this visit');
  see('This visit is still booked: no cancellation is recorded.');
  // The same choice again is the same request.
  mocked.cancelVisit.mockResolvedValue();
  await tap('Cancel visit');
  await reason('Other reason');
  await tap('Cancel visit');
  expect(mocked.cancelVisit.mock.calls[1][2]).toBe(mocked.cancelVisit.mock.calls[0][2]);
});

it.each([
  ['CANCELLED', 'This visit was already cancelled, so nothing changed.'],
  ['IN_PROGRESS', 'This visit has already started, so it cannot be cancelled.'],
  ['NO_SHOW', 'This visit can no longer be cancelled, so nothing changed. Check your appointments below.'],
] as const)('refused because the visit is now %s', async (status, text) => {
  const now = anAppointment({ status });
  mocked.cancelVisit.mockImplementation(async () => {
    answers(now, now);
    throw new WalkInError(409, { code: 'INVALID_STATE_TRANSITION' });
  });
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see(text);
});

it.each([403, 404])('refused with %s: own visit or no right, in plain words', async (status) => {
  mocked.cancelVisit.mockRejectedValue(new WalkInError(status, { code: status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', message: 'Server text' }));
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see('You cannot cancel this visit here. If it is your own visit, or of someone you act for, use the patient part of the app. Otherwise ask the clinic.');
  no('Server text');
});

it('a changed choice after a refusal is a new request', async () => {
  mocked.cancelVisit.mockRejectedValueOnce(new WalkInError(409, { code: 'CONCURRENT_MODIFICATION' }));
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see('The visit was being changed at the same time. Please try again.');
  await reason('The clinic is closed');
  await tap('Cancel visit');
  expect(mocked.cancelVisit.mock.calls[1][2]).not.toBe(mocked.cancelVisit.mock.calls[0][2]);
});

it('a failed read of the visit offers a retry and no cancel', async () => {
  mocked.fetchVisit.mockRejectedValueOnce(new TypeError('network'));
  await show();
  await options();
  see('We could not check this visit.');
  noButton('Cancel visit');
  await tap('Try again');
  expect(button('Cancel visit')).toBeTruthy();
});

it('a connection lost during the send does not leave the button waiting', async () => {
  mocked.cancelVisit.mockImplementation(async () => {
    onlineManager.setOnline(false);
    throw new TypeError('network');
  });
  await ask();
  await reason('Other reason');
  await tap('Cancel visit');
  see('We could not check this visit. It may or may not be cancelled. Try again.');
  expect(button('Cancel visit').props.accessibilityState.busy).toBe(false);
});

it('does not offer the action offline', async () => {
  mockOffline = true;
  await show();
  expect(button('Visit options MC-TEST').props.accessibilityState.disabled).toBe(true);
});
