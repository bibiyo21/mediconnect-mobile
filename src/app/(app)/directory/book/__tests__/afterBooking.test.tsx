/** The screen right after booking: "Pay" only where the server allows it. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import * as appointments from '@/features/appointments/api';
import * as booking from '@/features/booking/api';
import * as terms from '@/features/booking/terms';
import * as directory from '@/features/directory/api';
import * as hmo from '@/features/hmo/api';
import * as patients from '@/features/patients/api';
import * as scheduling from '@/features/scheduling/api';
import BookVisit from '../[doctorId]';
import { aMyProfile, anAppointment } from '../../../../../../testing/contract';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: () => ({ doctorId: 'd1' }),
  usePreventRemove: () => undefined,
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
let mockOffline = false;
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline }));
jest.mock('@/lib/api', () => ({ session: { mode: 'token', signOut: jest.fn() }, api: {}, prepareWrites: jest.fn() }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisits: jest.fn(), fetchVisit: jest.fn() }));
jest.mock('@/features/booking/api', () => ({ ...jest.requireActual('@/features/booking/api'), holdSlot: jest.fn(), releaseHold: jest.fn(), bookAppointment: jest.fn() }));
jest.mock('@/features/booking/terms', () => ({ ...jest.requireActual('@/features/booking/terms'), fetchTerms: jest.fn() }));
jest.mock('@/features/directory/api', () => ({ fetchDoctor: jest.fn(), fetchDoctorServices: jest.fn() }));
jest.mock('@/features/hmo/api', () => ({ ...jest.requireActual('@/features/hmo/api'), fetchCards: jest.fn() }));
jest.mock('@/features/patients/api', () => ({ fetchDependents: jest.fn(), fetchMyProfile: jest.fn() }));
jest.mock('@/features/scheduling/api', () => ({ ...jest.requireActual('@/features/scheduling/api'), fetchOpenTimes: jest.fn() }));

const mocked = jest.mocked({ ...appointments, ...booking, ...terms, ...directory, ...hmo, ...patients, ...scheduling });
const php = (amount: number) => ({ amount, currency: 'PHP' });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
  await settle();
};
const see = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
const notSee = (text: string | RegExp) => expect(screen.queryByText(text)).toBeNull();
const button = (name: string | RegExp) => screen.queryByRole('button', { name });

const HOLD_UNTIL = '2030-01-15T00:00:00Z';
const money = { hold_expires_at: HOLD_UNTIL, due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) };
const made = anAppointment({ status: 'PENDING_PAYMENT', ...money });
const read = (over: Parameters<typeof anAppointment>[0] = {}) => anAppointment({ status: 'PENDING_PAYMENT', allowed_actions: ['pay', 'cancel'], ...money, ...over });
const blocked = (pay_blocked_reason: NonNullable<ReturnType<typeof anAppointment>['pay_blocked_reason']>) => read({ allowed_actions: ['cancel'], pay_blocked_reason });

const PAY = 'Pay ₱200.00';
const MADE = /^You do not have a visit yet: it is not confirmed until you pay\. Nothing was charged\. It is listed in My visits\./;
const UNPAID = /^This visit is not confirmed until it is paid\./;
const OFFLINE = 'You are offline. Connect to the internet to see this visit.';
const INVITES = /[Bb]ook (again|another|a new|a later)/;

let client: QueryClient;
async function book() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><BookVisit /></View></QueryClientProvider>);
  await settle();
  await tap('9:00 AM', 'radio');
  await tap('Hold this time');
  await tap('Reserve this time');
  await settle();
}

beforeEach(() => {
  jest.resetAllMocks();
  mockOffline = false;
  mocked.fetchDoctor.mockResolvedValue({ id: 'd1', display_name: 'Dr. Test', practice_locations: [{ clinic_location_id: 'loc1', clinic_name: 'Test Clinic', location_name: 'Makati branch' }] } as never);
  mocked.fetchDoctorServices.mockResolvedValue([{ id: 's1', name: 'Consultation', duration_minutes: 20, fee: php(65000) }] as never);
  mocked.fetchOpenTimes.mockResolvedValue([{ slot_id: 'slot1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', local_date: '2030-01-15', timezone: 'Asia/Manila', clinic_location_id: 'loc1', doctor_service_id: 's1', service_name: 'Consultation', consultation_type: 'IN_PERSON', doctor_service_mode_id: 'm1' }]);
  mocked.fetchMyProfile.mockResolvedValue(aMyProfile());
  mocked.fetchDependents.mockResolvedValue([]);
  mocked.fetchVisits.mockResolvedValue({ items: [], next: null });
  mocked.holdSlot.mockResolvedValue({ reservation_id: 'r1', slot_id: 'slot1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', expires_at: new Date(Date.now() + 600_000).toISOString(), skew: 0 });
  mocked.fetchTerms.mockResolvedValue(null);
  mocked.bookAppointment.mockResolvedValue(made);
});
afterEach(async () => {
  await cleanup();
  client.clear();
});

it('while the visit is read, the booking is shown as made and "Pay" is not offered', async () => {
  mocked.fetchVisit.mockReturnValue(new Promise(() => undefined));
  await book();
  see('Payment needed');
  see(MADE);
  see('Checking payment');
  expect(button(/^Pay /)).toBeNull();
  await tap('View this visit');
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/appointments/[id]', params: { id: made.id } });
});

it('offers "Pay" with the amount of the read once the server allows it', async () => {
  mocked.fetchVisit.mockResolvedValue(read());
  await book();
  see(MADE);
  expect(mocked.fetchVisit).toHaveBeenCalledWith(made.id);
  notSee('Checking payment');
  await tap(PAY);
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/appointments/[id]', params: { id: made.id } });
});

it.each([
  ['approval_time_passed', 'It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.'],
  ['online_payment_unavailable', 'Online payment is not available right now. Your visit is not confirmed. Try again later, or contact the clinic.'],
  ['not_the_payer', 'Only the patient, or the person who manages their care here, can pay for this visit.'],
  ['not_awaiting_payment', 'Online payment is not available right now. Your visit is not confirmed. Try again later, or contact the clinic.'],
] as const)('%s: the reason in the present words, and no "Pay"', async (reason, text) => {
  mocked.fetchVisit.mockResolvedValue(blocked(reason));
  await book();
  see('Booking received');
  see(UNPAID);
  see(text);
  notSee(MADE);
  expect(button(/^Pay /)).toBeNull();
  expect(button('View this visit')).not.toBeNull();
});

it('hold_expired: says the reservation ended, whatever this device’s clock says, and no "Pay"', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('hold_expired'));
  await book();
  see(/^This visit is not confirmed until it is paid\. The reservation ended at .* Contact the clinic\.$/);
  expect(button(/^Pay /)).toBeNull();
});

it('under review: the website’s sentence, and nothing invites another booking', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('payment_under_review'));
  await book();
  see('We received a payment that does not match the amount. Our finance team is checking it. Do not pay again. Your visit is not confirmed.');
  see('Booking received');
  notSee(INVITES);
  notSee(MADE);
  notSee(UNPAID);
  expect(button(/^Pay /)).toBeNull();
});

it('a failed read is an error with a retry and a way to the visit, never "Pay"', async () => {
  mocked.fetchVisit.mockRejectedValue(new ApiError(500, { code: 'SERVER_ERROR' }));
  await book();
  see('Payment needed');
  see(MADE);
  expect(button('Try again')).not.toBeNull();
  expect(button('View this visit')).not.toBeNull();
  expect(button(/^Pay /)).toBeNull();
  mocked.fetchVisit.mockResolvedValue(read());
  await tap('Try again');
  expect(button(PAY)).not.toBeNull();
});

it('offline: says so, keeps the booking and offers no "Pay", not even from an earlier answer', async () => {
  mockOffline = false;
  mocked.fetchVisit.mockImplementation(async () => {
    mockOffline = true;
    return read();
  });
  await book();
  see(MADE);
  see(OFFLINE);
  expect(button('Try again')).not.toBeNull();
  expect(button('View this visit')).not.toBeNull();
  expect(button(/^Pay /)).toBeNull();
});

it.each([
  ['confirmed', { status: 'CONFIRMED' }, 'Your visit is booked.'],
  ['ended', { status: 'EXPIRED' }, 'This visit is no longer waiting for payment.'],
] as const)('a read that shows the visit %s says that, and no "Pay"', async (_, over, text) => {
  mocked.fetchVisit.mockResolvedValue(read({ ...over, allowed_actions: [] }));
  await book();
  see(text);
  notSee(MADE);
  notSee('Payment needed');
  expect(button(/^Pay /)).toBeNull();
});

it('a double press books once', async () => {
  mocked.bookAppointment.mockReturnValue(new Promise(() => undefined));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><BookVisit /></View></QueryClientProvider>);
  await settle();
  await tap('9:00 AM', 'radio');
  await tap('Hold this time');
  const press = screen.getByRole('button', { name: 'Reserve this time' });
  await act(async () => {
    fireEvent.press(press);
    fireEvent.press(press);
  });
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
});
