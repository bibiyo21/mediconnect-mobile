/** Booking with the clinic's terms (booking fees increment 19). Every amount is the server's. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as appointments from '@/features/appointments/api';
import * as booking from '@/features/booking/api';
import * as terms from '@/features/booking/terms';
import { termChanges } from '@/features/booking/terms';
import * as directory from '@/features/directory/api';
import * as hmo from '@/features/hmo/api';
import * as patients from '@/features/patients/api';
import * as scheduling from '@/features/scheduling/api';
import BookVisit from '../[doctorId]';
import { aCard, aDependent, aMyProfile, anAppointment, someTerms } from '../../../../../../testing/contract';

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
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/lib/api', () => ({ session: { mode: 'token', signOut: jest.fn() }, api: {}, prepareWrites: jest.fn() }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisits: jest.fn(), fetchVisit: jest.fn() }));
jest.mock('@/features/booking/api', () => ({ ...jest.requireActual('@/features/booking/api'), holdSlot: jest.fn(), releaseHold: jest.fn(), bookAppointment: jest.fn() }));
jest.mock('@/features/booking/terms', () => ({ ...jest.requireActual('@/features/booking/terms'), fetchTerms: jest.fn() }));
jest.mock('@/features/directory/api', () => ({ fetchDoctor: jest.fn(), fetchDoctorServices: jest.fn() }));
jest.mock('@/features/hmo/api', () => ({ ...jest.requireActual('@/features/hmo/api'), fetchCards: jest.fn() }));
jest.mock('@/features/patients/api', () => ({ fetchDependents: jest.fn(), fetchMyProfile: jest.fn() }));
jest.mock('@/features/scheduling/api', () => ({ ...jest.requireActual('@/features/scheduling/api'), fetchOpenTimes: jest.fn() }));

const mocked = jest.mocked({ ...appointments, ...booking, ...terms, ...directory, ...hmo, ...patients, ...scheduling });
const PAYS = 'Your visit is confirmed only after you pay online. If you do not pay in time, the time is released and you do not have a visit. Online payment is still being set up and may not work yet.';
const php = (amount: number) => ({ amount, currency: 'PHP' });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
  await settle();
};
const see = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
/** A labelled value is read as one. */
const fact = (text: string) => expect(screen.getByLabelText(text)).toBeTruthy();
const notSee = (text: string | RegExp) => expect(screen.queryByText(text)).toBeNull();
const disabled = (name: string) => screen.getByRole('button', { name }).props.accessibilityState.disabled;

let client: QueryClient;
/** To the review step: a time is held. */
async function held() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><BookVisit /></View></QueryClientProvider>);
  await settle();
  await tap('9:00 AM', 'radio');
  await tap('Hold this time');
}
const sent = (n = 0) => mocked.bookAppointment.mock.calls[n][0];
const keyOf = (n: number) => mocked.bookAppointment.mock.calls[n][1];

const NOTHING_ONLINE = 'You can cancel until your visit starts. You pay nothing online, so there is nothing to refund.';
const MISSED = 'If you do not come, the clinic can record a missed visit from 15 minutes after the start. Then ₱200.00 of the money you paid online is not returned.';

beforeEach(() => {
  jest.resetAllMocks();
  mocked.fetchDoctor.mockResolvedValue({ id: 'd1', display_name: 'Dr. Test', practice_locations: [{ clinic_location_id: 'loc1', clinic_name: 'Test Clinic', location_name: 'Makati branch' }] } as never);
  mocked.fetchDoctorServices.mockResolvedValue([{ id: 's1', name: 'Consultation', duration_minutes: 20, fee: php(65000) }] as never);
  mocked.fetchOpenTimes.mockResolvedValue([{ slot_id: 'slot1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', local_date: '2030-01-15', timezone: 'Asia/Manila', clinic_location_id: 'loc1', doctor_service_id: 's1', service_name: 'Consultation', consultation_type: 'IN_PERSON', doctor_service_mode_id: 'm1' }]);
  mocked.fetchMyProfile.mockResolvedValue(aMyProfile());
  mocked.fetchDependents.mockResolvedValue([aDependent()]);
  mocked.fetchVisits.mockResolvedValue({ items: [], next: null });
  mocked.fetchVisit.mockResolvedValue(anAppointment({ status: 'PENDING_PAYMENT', allowed_actions: ['pay'], hold_expires_at: '2030-01-15T00:00:00Z', due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) }));
  mocked.fetchCards.mockResolvedValue([aCard()]);
  mocked.holdSlot.mockResolvedValue({ reservation_id: 'r1', slot_id: 'slot1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', expires_at: new Date(Date.now() + 600_000).toISOString(), skew: 0 });
  mocked.fetchTerms.mockResolvedValue(someTerms());
  mocked.bookAppointment.mockResolvedValue(anAppointment({ status: 'PENDING_PAYMENT', hold_expires_at: '2030-01-15T00:00:00Z', due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) }));
});
afterEach(async () => {
  await cleanup();
  client.clear();
});

it('with the settings off (no terms) the screen and the booking are as before', async () => {
  mocked.fetchTerms.mockResolvedValue(null);
  await held();
  fact('Listed fee: ₱650.00');
  see(PAYS);
  notSee(/Reservation fee/);
  await tap('Reserve this time');
  expect(sent()).toStrictEqual({ reservation_id: 'r1', payer_type: 'SELF_PAY' });
});

it('a failed read of the terms is an error with a retry, never the old flow', async () => {
  mocked.fetchTerms.mockRejectedValue(new ApiError(500, { code: 'SERVER_ERROR' }));
  await held();
  see('We could not check the price and terms of this booking, so it cannot be booked yet.');
  notSee(/confirmed only after you pay/);
  expect(disabled('Book this time')).toBe(true);
  mocked.fetchTerms.mockResolvedValue(someTerms());
  await tap('Try again');
  see('How do you want to pay?');
});

it('says it is loading the price, and cannot book meanwhile', async () => {
  mocked.fetchTerms.mockReturnValue(new Promise(() => undefined));
  await held();
  see('Getting the price and payment rules');
  expect(disabled('Book this time')).toBe(true);
});

it('shows the server amounts and rules, asks how to pay, and sends both', async () => {
  await held();
  fact('Consultation fee: ₱650.00');
  fact('Reservation fee: ₱200.00');
  see('The reservation fee is part of the consultation fee.');
  see(MISSED);
  see('You can cancel for free until 14 January 2030, 9:00 AM (Philippine time). If you paid online, cancelling before then sends a refund request for all the money you paid. If you cancel later, ₱200.00 of it is not returned, and the refund request is for the rest, if you paid more. Staff must approve a refund request. If the clinic or doctor cancels, nothing is kept.');
  await tap('Reserve this time');
  see('Choose how to pay.');
  expect(mocked.bookAppointment).not.toHaveBeenCalled();
  await tap('Pay the reservation fee: ₱200.00 online now, ₱450.00 at the clinic', 'radio');
  see(PAYS);
  await tap('Reserve this time');
  expect(sent()).toStrictEqual({ reservation_id: 'r1', payer_type: 'SELF_PAY', accepted_terms: 'hash-1', payment_choice: 'RESERVATION_FEE' });
  see('Payment needed');
  fact('Still to pay online: ₱200.00');
  fact('To pay at the clinic: ₱450.00');
  notSee(/Paid online/);
  expect(screen.getByRole('button', { name: 'Pay ₱200.00' })).toBeTruthy();
});

it('one way to pay is stated, not asked', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), payment_options: [{ choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  await held();
  expect(screen.queryAllByRole('radio', { name: /online/ })).toHaveLength(0);
  fact('To pay online now: ₱650.00');
  fact('Reservation fee: None');
  notSee(/₱0\.00/);
  await tap('Reserve this time');
  expect(sent().payment_choice).toBe('FULL_ONLINE');
});

it('paying at a clinic that approves by hand: says so, and the result waits with the deadline', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), payment_options: [{ choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'MANUAL' }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  mocked.bookAppointment.mockResolvedValue(anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', due_at_clinic: php(65000) }));
  await held();
  await tap('Pay at the clinic: nothing now, ₱650.00 at the clinic', 'radio');
  see('The clinic must approve your request before your visit is confirmed. If it does not answer in time, the request ends and the time is released.');
  see(NOTHING_ONLINE);
  // A request that waits for the clinic is not yet a visit to pay for.
  notSee('You pay at the clinic. You do not pay anything online.');
  notSee(/confirmed only after you pay/);
  await tap('Send booking request');
  expect(sent().payment_choice).toBe('CLINIC');
  see('Waiting for the clinic');
  see(/Your visit is not confirmed yet\. The clinic has until 14 January 2030, 11:00 AM .* to answer\. If it does not, the request ends\./);
  notSee('Your visit is booked.');
  fact('To pay at the clinic: ₱650.00');
});

it('a follow-up label says only what the server says', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), follow_up_reduction: php(20000), payment_options: [{ choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'AUTO' }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  await held();
  see('Follow-up visit: you do not pay the ₱200.00 reservation fee, because our records show an earlier completed visit.');
  fact('Reservation fee: Waived');
});

it('a reduced follow-up fee says how much was taken off', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(10000), follow_up_reduction: php(10000) }));
  await held();
  see('Follow-up visit: the reservation fee is ₱100.00 lower, because our records show an earlier completed visit.');
});

it('changed terms book nothing: they are read again, the change is shown and asked again', async () => {
  mocked.bookAppointment.mockRejectedValueOnce(new ApiError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'terms_changed' }));
  await held();
  await tap(/Pay the reservation fee:/, 'radio');
  mocked.fetchTerms.mockResolvedValue(someTerms({ terms_hash: 'hash-2', consultation_fee: php(70000), total_due: php(70000), payment_options: [{ choice: 'RESERVATION_FEE', online_due: php(20000), at_clinic_due: php(50000) }, { choice: 'FULL_ONLINE', online_due: php(70000), at_clinic_due: php(0) }] }));
  await tap('Reserve this time');
  see('The price or rules changed, so nothing was booked. Check the changes, then try again.');
  see('Consultation fee: was ₱650.00, now ₱700.00');
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
  // The earlier choice is not carried over.
  await tap('Reserve this time');
  see('Choose how to pay.');
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
  await tap(/Pay the reservation fee:/, 'radio');
  await tap('Reserve this time');
  expect(sent(1).accepted_terms).toBe('hash-2');
  expect(keyOf(1)).not.toBe(keyOf(0));
});

it('a second press sends one booking; an unanswered one is resent unchanged with the same key', async () => {
  let fail!: (e: unknown) => void;
  mocked.bookAppointment.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await held();
  await tap(/Pay the reservation fee:/, 'radio');
  await tap('Reserve this time');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Reserve this time' })); });
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
  await act(async () => fail(new TypeError('network')));
  await settle();
  see(/We do not know whether your booking was made/);
  expect(screen.getByRole('radio', { name: /Pay everything online/ }).props.accessibilityState.disabled).toBe(true);
  await tap('Reserve this time');
  expect(sent(1)).toStrictEqual(sent(0));
  expect(keyOf(1)).toBe(keyOf(0));
});

it('a changed choice after a refusal gets a new key, and the limit is said plainly', async () => {
  const limit = 'This patient already has 3 upcoming appointments to pay at the clinic. Cancel one, or pay for this one online.';
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), payment_options: [{ choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'AUTO' }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  mocked.bookAppointment.mockRejectedValueOnce(new ApiError(422, { code: 'VALIDATION_FAILED', errors: { payment_choice: [limit] } }));
  await held();
  await tap(/Pay at the clinic/, 'radio');
  await tap('Book this time');
  see(limit);
  await tap(/Pay everything online/, 'radio');
  await tap('Reserve this time');
  expect(sent(1).payment_choice).toBe('FULL_ONLINE');
  expect(keyOf(1)).not.toBe(keyOf(0));
});

it('an HMO visit sends the accepted terms and no way to pay, and shows no amount as due', async () => {
  mocked.fetchTerms.mockImplementation(async (_id, payer) => (payer === 'HMO' ? someTerms({ payer_type: 'HMO', terms_hash: 'hmo-hash', reservation_fee: php(0), payment_options: [] }) : someTerms()));
  mocked.bookAppointment.mockResolvedValue(anAppointment({ payer_type: 'HMO' }));
  await held();
  await tap('Use an HMO card', 'radio');
  await tap(/Sample HMO/, 'radio');
  notSee(/Reservation fee/);
  notSee(/To pay online now/);
  see('You do not pay anything online, so there is nothing to refund if you cancel.');
  notSee(MISSED);
  await tap('Book this time');
  expect(sent()).toStrictEqual({ reservation_id: 'r1', payer_type: 'HMO', hmo_membership_id: 'c1', accepted_terms: 'hmo-hash' });
});

it('a free visit of a clinic that approves by hand sends a request with the terms only', async () => {
  mocked.fetchDoctorServices.mockResolvedValue([{ id: 's1', name: 'Consultation', duration_minutes: 20, fee: php(0) }] as never);
  mocked.fetchTerms.mockResolvedValue(someTerms({ consultation_fee: php(0), total_due: php(0), reservation_fee: php(0), payment_options: [], approval_mode: 'MANUAL' }));
  mocked.bookAppointment.mockResolvedValue(anAppointment({ status: 'PENDING_CONFIRMATION', fee: php(0) }));
  await held();
  see('The clinic must approve your request before your visit is confirmed. If it does not answer in time, the request ends and the time is released.');
  await tap('Send booking request');
  expect(sent()).toStrictEqual({ reservation_id: 'r1', payer_type: 'SELF_PAY', accepted_terms: 'hash-1' });
});

it('an HMO visit whose price changed shows the change and the new fee before asking again', async () => {
  const hmoTerms = (over: Parameters<typeof someTerms>[0] = {}) => someTerms({ payer_type: 'HMO', terms_hash: 'hmo-hash', reservation_fee: php(0), payment_options: [], ...over });
  mocked.fetchTerms.mockImplementation(async (_id, payer) => (payer === 'HMO' ? hmoTerms() : someTerms()));
  mocked.bookAppointment.mockRejectedValueOnce(new ApiError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'terms_changed' }));
  mocked.bookAppointment.mockResolvedValue(anAppointment({ payer_type: 'HMO' }));
  await held();
  await tap('Use an HMO card', 'radio');
  await tap(/Sample HMO/, 'radio');
  fact('Listed fee: ₱650.00');
  mocked.fetchTerms.mockImplementation(async (_id, payer) => (payer === 'HMO' ? hmoTerms({ terms_hash: 'hmo-hash-2', consultation_fee: php(70000), total_due: php(70000) }) : someTerms({ terms_hash: 'hash-2', consultation_fee: php(70000), total_due: php(70000) })));
  await tap('Book this time');
  see('Consultation fee: was ₱650.00, now ₱700.00');
  fact('Listed fee: ₱700.00');
  // The changes belong to the payer they were read for: the other payer's terms are not compared with them.
  await tap('I will pay myself', 'radio');
  notSee(/is now offered/);
  notSee(/Consultation fee: was/);
  await tap('Use an HMO card', 'radio');
  await tap(/Sample HMO/, 'radio');
  see('Consultation fee: was ₱650.00, now ₱700.00');
  await tap('Book this time');
  expect(sent(1).accepted_terms).toBe('hmo-hash-2');
});

it('a request left on the result screen past its deadline stops saying the clinic has time', async () => {
  mocked.bookAppointment.mockResolvedValue(anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: new Date(Date.now() + 500).toISOString() }));
  await held();
  await tap(/Pay the reservation fee:/, 'radio');
  await tap('Reserve this time');
  see(/The clinic has until/);
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  notSee(/The clinic has until/);
  see(/The clinic had until/);
});

it('a reservation fee that appeared or went is compared with "none", not "Free"', () => {
  const none = someTerms({ reservation_fee: php(0), follow_up_reduction: php(0) });
  const some = someTerms({ reservation_fee: php(20000), follow_up_reduction: php(10000) });
  expect(termChanges(none, some)).toEqual(expect.arrayContaining(['Reservation fee: was none, now ₱200.00', 'Follow-up reduction: was none, now ₱100.00']));
  expect(termChanges(some, none)).toEqual(expect.arrayContaining(['Reservation fee: was ₱200.00, now none']));
  expect(termChanges(someTerms({ consultation_fee: php(0), total_due: php(0) }), someTerms())).toEqual(expect.arrayContaining(['Consultation fee: was none, now ₱650.00', 'Total for this visit: was none, now ₱650.00']));
});

it('where every way to pay is online the button says reserve before one is chosen', async () => {
  await held();
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeTruthy();
  await tap('Reserve this time');
  see('Choose how to pay.');
  expect(mocked.bookAppointment).not.toHaveBeenCalled();
});

it('where one way is at the clinic the button does not say reserve before one is chosen', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), payment_options: [{ choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'AUTO' }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  await held();
  expect(screen.getByRole('button', { name: 'Book this time' })).toBeTruthy();
});

/** The website's W-1: the check screen must name what was held, whatever is pressed while it is asked for. */
const dependentName = `${aDependent().first_name} ${aDependent().last_name}`;
const twoTimes = async () => {
  const first = (await mocked.fetchOpenTimes('d1', '', ''))[0];
  mocked.fetchOpenTimes.mockResolvedValue([first, { ...first, slot_id: 'slot2', starts_at: '2030-01-15T02:00:00Z', ends_at: '2030-01-15T02:20:00Z' }]);
};

it('another time and person chosen while the hold is asked for change nothing on the check screen', async () => {
  await twoTimes();
  const made = await mocked.holdSlot({ slot_id: 'slot1', patient_profile_id: 'p1' }, 'k');
  mocked.holdSlot.mockClear();
  let answer!: (hold: typeof made) => void;
  mocked.holdSlot.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await held();
  await tap('10:00 AM', 'radio');
  await tap(dependentName, 'radio');
  await act(async () => answer(made));
  await settle();
  expect(mocked.holdSlot).toHaveBeenCalledTimes(1);
  expect(mocked.holdSlot.mock.calls[0][0]).toStrictEqual({ slot_id: 'slot1', patient_profile_id: aMyProfile().id });
  fact('When: 15 January 2030, 9:00 AM (Philippine time)');
  fact(`Patient: Me (${aMyProfile().first_name} ${aMyProfile().last_name})`);
});

it('while the terms load the time and person cannot be changed, and choosing again holds again', async () => {
  await twoTimes();
  mocked.fetchTerms.mockReturnValue(new Promise(() => undefined));
  await held();
  see('Getting the price and payment rules');
  expect(screen.queryByRole('radio', { name: '10:00 AM' })).toBeNull();
  expect(screen.queryByRole('radio', { name: dependentName })).toBeNull();
  mocked.releaseHold.mockResolvedValue(undefined);
  mocked.holdSlot.mockResolvedValue({ reservation_id: 'r2', slot_id: 'slot2', starts_at: '2030-01-15T02:00:00Z', ends_at: '2030-01-15T02:20:00Z', expires_at: new Date(Date.now() + 600_000).toISOString(), skew: 0 });
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_id: 'r2' }));
  await tap('Choose another time');
  await tap('10:00 AM', 'radio');
  await tap(dependentName, 'radio');
  await tap('Hold this time');
  fact('When: 15 January 2030, 10:00 AM (Philippine time)');
  fact(`Patient: ${dependentName}`);
  await tap(/Pay the reservation fee:/, 'radio');
  await tap('Reserve this time');
  expect(sent().reservation_id).toBe('r2');
});

it('paying at the clinic is said the same way after booking, and the payer is named', async () => {
  mocked.fetchTerms.mockResolvedValue(someTerms({ reservation_fee: php(0), payment_options: [{ choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'AUTO' }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] }));
  mocked.bookAppointment.mockResolvedValue(anAppointment({ due_at_clinic: php(65000) }));
  await held();
  expect(screen.getByRole('radio', { name: 'Pay everything online: ₱650.00 now, nothing at the clinic' })).toBeTruthy();
  await tap(/Pay at the clinic/, 'radio');
  see('You pay at the clinic. You do not pay anything online.');
  see(NOTHING_ONLINE);
  await tap('Book this time');
  see('You pay at the clinic. You do not pay anything online.');
  fact('Payment: I will pay myself');
});

it('a payment option whose amount went to nothing is "none" in the changes', () => {
  const was = someTerms();
  const now = someTerms({ payment_options: [{ choice: 'RESERVATION_FEE', online_due: php(20000), at_clinic_due: php(0) }, { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) }] });
  expect(termChanges(was, now)).toContain('Pay the reservation fee, at the clinic: was ₱450.00, now none');
});

it('without terms and without a listed fee the payment sentence starts after the colon', async () => {
  mocked.fetchTerms.mockResolvedValue(null);
  mocked.fetchDoctorServices.mockResolvedValue([]);
  await held();
  see(`If this service has a fee: y${PAYS.slice(1)}`);
});

it('names every money line and way to pay that changed, in the same words as the website', () => {
  const ways = (online: number, atClinic: number, clinic: number, full: number): Parameters<typeof someTerms>[0] => ({ payment_options: [{ choice: 'RESERVATION_FEE', online_due: php(online), at_clinic_due: php(atClinic) }, { choice: 'CLINIC', online_due: php(0), at_clinic_due: php(clinic), approval_mode: 'AUTO' }, { choice: 'FULL_ONLINE', online_due: php(full), at_clinic_due: php(0) }] });
  expect(termChanges(someTerms(ways(20000, 45000, 65000, 65000)), someTerms({ ...ways(25000, 50000, 75000, 75000), consultation_fee: php(75000), reservation_fee: php(25000), total_due: php(75000) }))).toStrictEqual([
    'Consultation fee: was ₱650.00, now ₱750.00',
    'Reservation fee: was ₱200.00, now ₱250.00',
    'Total for this visit: was ₱650.00, now ₱750.00',
    'Pay the reservation fee, online: was ₱200.00, now ₱250.00',
    'Pay the reservation fee, at the clinic: was ₱450.00, now ₱500.00',
    'Pay at the clinic: was ₱650.00, now ₱750.00',
    'Pay everything online: was ₱650.00, now ₱750.00',
  ]);
});

const byHandTerms = () => someTerms({
  approval_mode: 'MANUAL',
  payment_options: [
    { choice: 'RESERVATION_FEE', online_due: php(20000), at_clinic_due: php(45000), approval_mode: 'MANUAL' },
    { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0), approval_mode: 'MANUAL' },
  ],
});
const PAY_THEN_APPROVE = 'First you pay online. Then the clinic must approve your request before your visit is confirmed. If the clinic declines or does not answer in time, all the money you paid is returned. If you do not pay in time, the time is released and you do not have a visit. Online payment is still being set up and may not work yet.';

it('paid online at a clinic that approves by hand: pay first, then approval, and the money returns', async () => {
  mocked.fetchTerms.mockResolvedValue(byHandTerms());
  mocked.bookAppointment.mockResolvedValue(anAppointment({ status: 'PENDING_PAYMENT', approval_mode: 'MANUAL', hold_expires_at: '2030-01-15T00:00:00Z', due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) }));
  await held();
  // Every way is online, so this is true before a way is chosen.
  see(PAY_THEN_APPROVE);
  see('If you cancel before the clinic answers, all the money you paid is returned. After the clinic approves: you can cancel for free until 14 January 2030, 9:00 AM (Philippine time). If you paid online, cancelling before then sends a refund request for all the money you paid. If you cancel later, ₱200.00 of it is not returned, and the refund request is for the rest, if you paid more. Staff must approve a refund request. If the clinic or doctor cancels, nothing is kept.');
  notSee(PAYS);
  notSee(/request ends and the time is released/);
  await tap(/Pay the reservation fee:/, 'radio');
  see(PAY_THEN_APPROVE);
  await tap('Reserve this time');
  expect(sent().payment_choice).toBe('RESERVATION_FEE');
  see(/reserved.*After you pay, the clinic must still approve your request\.$/);
});

const tooOld = () => new ApiError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'update_required' });
const OLD = 'This version of the app is too old to book here, so nothing was booked. Update the app, then try again.';
const CHANGED = 'The price or rules changed, so nothing was booked. Check the changes, then try again.';

it('an app too old to book says so where there are still no terms, and nothing is sent again', async () => {
  mocked.fetchTerms.mockResolvedValue(null);
  mocked.bookAppointment.mockRejectedValueOnce(tooOld());
  await held();
  await tap('Reserve this time');
  see(OLD);
  expect(mocked.fetchTerms).toHaveBeenCalledTimes(2);
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
});

it('update_required: the terms are read again, shown, and the person chooses before anything is sent', async () => {
  mocked.fetchTerms.mockResolvedValueOnce(null).mockResolvedValue(someTerms());
  mocked.bookAppointment.mockRejectedValueOnce(tooOld());
  await held();
  await tap('Reserve this time');
  see(CHANGED);
  see('How do you want to pay?');
  notSee(OLD);
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
  await tap(/Pay the reservation fee:/, 'radio');
  await tap('Reserve this time');
  expect(sent(1)).toStrictEqual({ reservation_id: 'r1', payer_type: 'SELF_PAY', accepted_terms: 'hash-1', payment_choice: 'RESERVATION_FEE' });
  expect(keyOf(1)).not.toBe(keyOf(0));
});

it.each([['terms', CHANGED], ['no terms', OLD]])('update_required, the read fails and the retry finds %s', async (found, text) => {
  mocked.fetchTerms.mockResolvedValueOnce(null).mockRejectedValueOnce(new ApiError(500, { code: 'SERVER_ERROR' })).mockResolvedValue(found === 'terms' ? someTerms() : null);
  mocked.bookAppointment.mockRejectedValueOnce(tooOld());
  await held();
  await tap('Reserve this time');
  see('The price or rules changed, so nothing was booked.');
  see('We could not check the price and terms of this booking, so it cannot be booked yet.');
  notSee(OLD);
  await tap('Try again');
  see(text);
  expect(mocked.bookAppointment).toHaveBeenCalledTimes(1);
});
