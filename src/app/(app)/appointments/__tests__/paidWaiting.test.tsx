/** A visit that was paid online and waits for the clinic, ended requests and waived fees. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import * as payments from '@/features/payments/api';
import { WalkInError } from '@/features/walkins/api';
import VisitScreen from '../[id]';
import { anAppointment, aPayment } from '../../../../../testing/contract';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: () => ({ id: 'ap1' }),
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: () => false }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/CheckInCard', () => ({ CheckInCard: () => null }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisit: jest.fn(), cancelVisit: jest.fn() }));
jest.mock('@/features/payments/api', () => ({ fetchPayment: jest.fn(), startPayment: jest.fn(), cancelPayment: jest.fn() }));

const mocked = jest.mocked({ ...api, ...payments });
const php = (amount: number) => ({ amount, currency: 'PHP' });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
  await settle();
};
const see = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
const notSee = (text: string | RegExp) => expect(screen.queryByText(text)).toBeNull();
let client: QueryClient;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><VisitScreen /></View></QueryClientProvider>);
  await settle();
  await settle();
}
beforeEach(() => jest.resetAllMocks());
afterEach(async () => {
  await cleanup();
  client.clear();
});

const received = (over: Parameters<typeof aPayment>[0]) => aPayment({ status: 'PAID', amount: php(20000), paid_at: '2030-01-10T00:00:00Z', ...over });
const waiting = anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', due_at_clinic: php(45000), paid_online: php(20000), due_online: php(0), allowed_actions: ['cancel'], cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z', refund_by_itself: true } });

it('waiting, paid: says so, offers no payment, and cancelling returns all of it', async () => {
  mocked.fetchVisit.mockResolvedValue(waiting);
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: 'PENDING_CONFIRMATION' }));
  await show();
  see(/^We received your payment\. Your visit is not confirmed yet\. The clinic has until 14 January 2030/);
  see('We received your GCash payment of ₱200.00.');
  expect(screen.queryByRole('button', { name: /Continue to pay/ })).toBeNull();
  await tap('Cancel visit');
  see('Cancelling returns all the money you paid: ₱200.00.');
  notSee(/Staff must approve/);
  notSee(/Free cancellation/);
});

it.each([
  ['declined', { status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED' }, 'The clinic declined this request.', 'Declined by the clinic'],
  ['unanswered', { status: 'EXPIRED', expiry_reason: 'CLINIC_DID_NOT_ANSWER' }, 'The clinic did not answer in time, so this request ended.', 'Not answered in time'],
  ['paid too late', { status: 'EXPIRED', expiry_reason: 'PAYMENT_TOO_LATE_FOR_CLINIC' }, 'Your payment came too late for the clinic to answer before the visit, so this request ended.', 'Paid too late'],
] as const)('%s, paid: the money sentence follows the refund record, and no "reserved time has ended"', async (_, over, why, label) => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ ...over, due_at_clinic: php(0), paid_online: php(20000), due_online: php(0) }));
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: over.status, refund: { status: 'PROCESSING', reason_code: 'BOOKING_NOT_APPROVED', amount: php(20000) } }));
  await show();
  see(`${why} You do not have a visit. The money you paid is being returned.`);
  see(label);
  see('We received your GCash payment of ₱200.00. A refund of ₱200.00 is approved but not completed yet.');
  notSee('The reserved time has ended.');
  expect(screen.getByRole('button', { name: 'Book another time' })).toBeTruthy();
});

it('ended with a refund that failed: no sentence about the money, the payment part says it', async () => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED', due_at_clinic: php(0), paid_online: php(20000) }));
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: 'CANCELLED', refund: { status: 'FAILED', reason_code: 'BOOKING_NOT_APPROVED', amount: php(20000) } }));
  await show();
  see('The clinic declined this request. You do not have a visit.');
  see('We received your GCash payment of ₱200.00. A refund of ₱200.00 did not go through. Contact the clinic.');
});

it('a fee waived by staff has its line', async () => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ reservation_fee_waived_by_clinic: true, due_at_clinic: php(65000) }));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see('The clinic waived the reservation fee. You pay at the clinic.');
});

const unpaid = (allowed_actions: ReturnType<typeof anAppointment>['allowed_actions'], approval_mode?: 'AUTO' | 'MANUAL') =>
  anAppointment({ status: 'PENDING_PAYMENT', approval_mode, allowed_actions, hold_expires_at: new Date(Date.now() + 600_000).toISOString(), due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) });
const GONE = 'This visit can no longer be paid for here. The clinic may not have enough time left to answer before it. Book another time, or contact the clinic.';
const THEN = /After you pay, the clinic must still approve your request\./;
const SEND = 'To send your request to the clinic, pay ₱200.00.';

it('unpaid at a clinic that approves by hand: says that approval follows the payment', async () => {
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay'], 'MANUAL'));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see(/^This visit is not confirmed until it is paid\..*After you pay, the clinic must still approve your request\.$/);
  see(SEND);
});

it.each([['AUTO' as const], [undefined]])('unpaid where approval_mode is %s: as before', async (mode) => {
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay'], mode));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see(/^This visit is not confirmed until it is paid\./);
  notSee(THEN);
  notSee(SEND);
  await cleanup();
  mocked.fetchVisit.mockResolvedValue(unpaid([], mode));
  await show();
  see(/Online payment is not available right now/);
  notSee(GONE);
});

it('a start refused because the clinic has no time left: its text, no form after it, and it is remembered', async () => {
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay']));
  mocked.fetchPayment.mockResolvedValue(null);
  mocked.startPayment.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'approval_time_passed' }));
  await show();
  await tap('GCash', 'radio');
  // The server still offering `pay` on the next read changes nothing: no form.
  await tap('Continue to pay ₱200.00');
  see('It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.');
  expect(screen.queryByRole('button', { name: /Continue to pay/ })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'GCash' })).toBeNull();
  notSee(/Online payment is not available right now/);
  expect(screen.getByRole('button', { name: 'Book another time' })).toBeTruthy();
  expect(mocked.startPayment).toHaveBeenCalledTimes(1);
});

it('another 404 than the API’s own is "could not check" in the payment card', async () => {
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay']));
  mocked.fetchPayment.mockRejectedValue(new ApiError(404, {}));
  await show();
  see('We could not check the payment. Do not pay again until you can see it here.');
  expect(screen.queryByRole('button', { name: /Continue to pay/ })).toBeNull();
});

it('after that refusal an open payment offers no link and no restart', async () => {
  const open = aPayment({ status: 'PENDING', next_action: null, expires_at: new Date(Date.now() + 300_000).toISOString() });
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay']));
  mocked.fetchPayment.mockResolvedValue(open);
  mocked.startPayment.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'approval_time_passed' }));
  await show();
  await tap('Get the payment link again');
  see('It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.');
  expect(screen.queryByRole('button', { name: 'Get the payment link again' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('the clinic approves while the cancel question is open: nothing is cancelled, and the new outcome is asked with a new key', async () => {
  const preview = { refund_eligibility: 'FULL' as const, refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z' };
  mocked.fetchVisit.mockResolvedValue(waiting);
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: 'PENDING_CONFIRMATION' }));
  mocked.cancelVisit.mockImplementationOnce(async () => {
    mocked.fetchVisit.mockResolvedValue({ ...waiting, status: 'CONFIRMED', confirm_by: undefined, cancellation_preview: preview });
    throw new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'refund_changed' });
  }).mockResolvedValue(undefined);
  await show();
  await tap('Cancel visit');
  see('Cancelling returns all the money you paid: ₱200.00.');
  await tap('Another reason', 'radio');
  await tap('Yes, cancel it');
  see(/refund outcome changed, so nothing was cancelled/);
  see('Cancelling will open a refund request for ₱200.00. Staff must approve it before any money is returned.');
  notSee(/returns all the money/);
  expect(mocked.cancelVisit).toHaveBeenCalledTimes(1);
  await tap('Yes, cancel it');
  const [first, second] = mocked.cancelVisit.mock.calls;
  expect(first[1]).toStrictEqual({ reason: 'OTHER', expected_refund_eligibility: 'FULL', expected_refund_by_itself: true });
  expect(second[1]).toStrictEqual({ reason: 'OTHER', expected_refund_eligibility: 'FULL', expected_refund_by_itself: false });
  expect(second[2]).not.toBe(first[2]);
});

it('a waiting visit whose preview does not say the money returns by itself: no such sentence, and false is sent', async () => {
  mocked.fetchVisit.mockResolvedValue({ ...waiting, cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z' } });
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: 'PENDING_CONFIRMATION' }));
  mocked.cancelVisit.mockResolvedValue(undefined);
  await show();
  await tap('Cancel visit');
  notSee(/returns all the money you paid:/);
  see(/Staff must approve/);
  await tap('Another reason', 'radio');
  await tap('Yes, cancel it');
  expect(mocked.cancelVisit.mock.calls[0][1]).toStrictEqual({ reason: 'OTHER', expected_refund_eligibility: 'FULL', expected_refund_by_itself: false });
});

it.each([
  ['waived', { due_at_clinic: php(65000) }],
  ['with an online amount still shown', { paid_online: php(20000), due_online: php(0), due_at_clinic: php(45000) }],
])('a cancel question where the payment has a refund does not send the patient to the clinic (%s)', async (_, over) => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ ...over, status: 'CONFIRMED', allowed_actions: ['cancel'], cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: null, free_cancel_until: null } }));
  mocked.fetchPayment.mockResolvedValue(received({ appointment_status: 'CONFIRMED', refund: { status: 'REQUESTED', reason_code: 'CAPTURE_ON_CANCELLED_BOOKING', amount: php(20000) } }));
  await show();
  await tap('Cancel visit');
  see('Cancelling will not open a refund request.');
});

// Booking fees increment 13 (booking-fees-wording-3.md).
const TOO_LATE = 'It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.';
const UNAVAILABLE = 'Online payment is not available right now. Your visit is not confirmed. Try again later, or contact the clinic.';
const NOT_PAYER = 'Only the patient, or the person who manages their care here, can pay for this visit.';
const REVIEW = 'We received a payment that does not match the amount. Our finance team is checking it. Do not pay again.';
const contradicts = /can no longer be paid for here|Pay below|After you pay|We cannot offer a payment page|To send your request/;
const blocked = (pay_blocked_reason: NonNullable<ReturnType<typeof anAppointment>['pay_blocked_reason']>) => ({ ...unpaid([], 'MANUAL'), pay_blocked_reason });

it.each([['approval_time_passed', TOO_LATE], ['online_payment_unavailable', UNAVAILABLE], ['not_the_payer', NOT_PAYER], ['payment_under_review', REVIEW]] as const)('says %s once, with no contradiction', async (reason, text) => {
  mocked.fetchVisit.mockResolvedValue(blocked(reason));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  expect(screen.getAllByText(text)).toHaveLength(1);
  notSee(contradicts);
  expect(screen.queryByRole('button', { name: /Continue to pay/ })).toBeNull();
  expect(screen.queryAllByRole('button', { name: 'Book another time' })).toHaveLength(reason === 'approval_time_passed' ? 1 : 0);
});

it('says it also to a caller who may not read the payment', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('not_the_payer'));
  mocked.fetchPayment.mockRejectedValue(new ApiError(403, {}));
  await show();
  see(NOT_PAYER);
});

it('shows the ended reservation where the server says the hold expired', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('hold_expired'));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see(/^This visit is not confirmed until it is paid\. The reservation ended at/);
  expect(screen.getByRole('button', { name: 'Book a new time' })).toBeTruthy();
  notSee(/Online payment is not available/);
});

it('offers no other time while finance checks a payment, even after the reservation ended', async () => {
  mocked.fetchVisit.mockResolvedValue({ ...blocked('payment_under_review'), hold_expires_at: '2020-01-01T00:00:00Z' });
  mocked.fetchPayment.mockResolvedValue(aPayment({ status: 'FAILED', under_review: true }));
  await show();
  notSee(/Book again|reserved time has ended/);
  expect(screen.queryByRole('button', { name: /Book (a new|another) time/ })).toBeNull();
});

it('says too late instead of the old line while a payment is open', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('approval_time_passed'));
  mocked.fetchPayment.mockResolvedValue(aPayment({ status: 'PENDING', expires_at: new Date(Date.now() + 300_000).toISOString() }));
  await show();
  expect(screen.getAllByText(TOO_LATE)).toHaveLength(1);
  notSee(contradicts);
});

it('not_awaiting_payment: the general text, and the visit is read once more', async () => {
  mocked.fetchVisit.mockResolvedValue(blocked('not_awaiting_payment'));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  expect(screen.getAllByText(UNAVAILABLE)).toHaveLength(1);
  expect(mocked.fetchVisit).toHaveBeenCalledTimes(2);
});

it('no reason (an older server): the general text', async () => {
  mocked.fetchVisit.mockResolvedValue(unpaid([], 'MANUAL'));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see(UNAVAILABLE);
  notSee(GONE);
});

const desk = (id: string, amount: number, method: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER') => ({ id, amount_collected: amount, currency: 'PHP', method, recorded_at: '2030-01-15T03:00:00Z' });
const NOTE = 'The clinic recorded these payments. If something is wrong, contact the clinic. This is not an official receipt.';

it('a completed visit: what was paid at the clinic, what is left and each recorded payment', async () => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ status: 'COMPLETED', paid_at_clinic: php(50000), due_at_clinic: php(15000), desk_payments: [desk('d1', 20000, 'CASH'), desk('d2', 10000, 'CARD'), desk('d3', 15000, 'BANK_TRANSFER'), desk('d4', 5000, 'OTHER')] }));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  expect(screen.getByLabelText('Paid at the clinic: ₱500.00')).toBeTruthy();
  expect(screen.getByLabelText('Still to pay at the clinic: ₱150.00')).toBeTruthy();
  see('15 January 2030 · Cash · ₱200.00');
  see('15 January 2030 · Card · ₱100.00');
  see('15 January 2030 · Bank transfer · ₱150.00');
  see('15 January 2030 · Other · ₱50.00');
  see(NOTE);
  notSee(/paid in full/i);
});

it('nothing left, also after a waived fee: no word about a rest', async () => {
  mocked.fetchVisit.mockResolvedValue(anAppointment({ status: 'COMPLETED', reservation_fee_waived_by_clinic: true, paid_at_clinic: php(65000), due_at_clinic: php(0), desk_payments: [desk('d1', 65000, 'CASH')] }));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  see('The clinic waived the reservation fee.');
  expect(screen.queryByLabelText(/Still to pay|To pay at the clinic/)).toBeNull();
  notSee(/paid in full|You pay at the clinic/i);
});

// While finance checks a payment, nothing invites another booking, also where the visit has ended.
const INVITES = /[Bb]ook (again|another|a new|a later)/;
const ended = (over: Parameters<typeof anAppointment>[0]) => anAppointment({ due_at_clinic: php(0), paid_online: php(20000), due_online: php(0), hold_expires_at: '2020-01-01T00:00:00Z', ...over });
const checked = (appointment_status: 'EXPIRED' | 'CANCELLED') => aPayment({ status: 'FAILED', under_review: true, appointment_status, next_action: null });

it.each([
  ['with no reason', { status: 'EXPIRED' }],
  ['unanswered', { status: 'EXPIRED', expiry_reason: 'CLINIC_DID_NOT_ANSWER' }],
  ['paid too late', { status: 'EXPIRED', expiry_reason: 'PAYMENT_TOO_LATE_FOR_CLINIC' }],
  ['declined', { status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED' }],
] as const)('under review, ended %s: no sentence, button or link to book again', async (_, over) => {
  mocked.fetchVisit.mockResolvedValue(ended(over));
  mocked.fetchPayment.mockResolvedValue(checked(over.status));
  await show();
  see(/^We received a payment that does not match the amount\. Our finance team is checking it\. Do not pay again\./);
  notSee(INVITES);
  expect(screen.queryByRole('button', { name: INVITES })).toBeNull();
  expect(screen.queryByRole('link', { name: INVITES })).toBeNull();
});

it.each([
  ['is loading', () => new Promise<never>(() => undefined)],
  ['failed', () => Promise.reject(new ApiError(500, { code: 'SERVER_ERROR' }))],
  ['is refused', () => Promise.reject(new ApiError(403, {}))],
])('an ended request offers no new time while the payment read %s', async (_, answer) => {
  mocked.fetchVisit.mockResolvedValue(ended({ status: 'EXPIRED', expiry_reason: 'CLINIC_DID_NOT_ANSWER' }));
  mocked.fetchPayment.mockImplementation(answer);
  await show();
  see(/^The clinic did not answer in time/);
  expect(screen.queryByRole('button', { name: INVITES })).toBeNull();
});

it('an ended request without a payment to check keeps its "Book another time"', async () => {
  mocked.fetchVisit.mockResolvedValue(ended({ status: 'EXPIRED', expiry_reason: 'CLINIC_DID_NOT_ANSWER', payer_type: 'HMO' }));
  await show();
  expect(screen.getByRole('button', { name: 'Book another time' })).toBeTruthy();
  expect(mocked.fetchPayment).not.toHaveBeenCalled();
});

it('a refusal that says "Book again" goes once finance is found to check the payment', async () => {
  mocked.fetchVisit.mockResolvedValue(unpaid(['pay']));
  mocked.fetchPayment.mockResolvedValue(null);
  await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(checked('EXPIRED'));
    mocked.fetchVisit.mockResolvedValue(ended({ status: 'EXPIRED' }));
    throw new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'hold_expired' });
  });
  await tap('GCash', 'radio');
  await tap(/^Continue to pay/);
  await settle();
  see(/^We received a payment that does not match the amount/);
  notSee(INVITES);
});
