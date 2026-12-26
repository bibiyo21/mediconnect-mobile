/** One visit: cancel with the server's outcome, and paying yourself only after an explicit tick. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import * as booking from '@/features/booking/api';
import * as payments from '@/features/payments/api';
import * as scheduling from '@/features/scheduling/api';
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
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisit: jest.fn(), cancelVisit: jest.fn(), consentSelfPay: jest.fn(), moveVisit: jest.fn(), answerProposal: jest.fn() }));
jest.mock('@/features/booking/api', () => ({ ...jest.requireActual('@/features/booking/api'), holdSlot: jest.fn(), releaseHold: jest.fn() }));
jest.mock('@/features/payments/PaymentPanel', () => {
  const { Text: T } = jest.requireActual('react-native');
  return { PaymentPanel: () => <T>payment panel</T> };
});
jest.mock('@/features/payments/api', () => ({ fetchPayment: jest.fn() }));
jest.mock('@/features/scheduling/api', () => ({ ...jest.requireActual('@/features/scheduling/api'), fetchOpenTimes: jest.fn() }));

const mocked = jest.mocked({ ...api, ...booking, ...payments, ...scheduling });

const visit = (over: Partial<api.AppointmentDetail> = {}): api.AppointmentDetail => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: 'p1', first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Test Doctor' }, location: { id: 'l1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Test Clinic' },
  service: { id: 's1', name: 'Consultation' }, payer_type: 'HMO', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, history: [], allowed_actions: ['cancel'], reschedule_proposal: null, doctor_service_mode_id: 'm1',
  cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null },
  coverage: { id: 'cov1', status: 'REJECTED', loa_required: null, checked_at: null, self_pay_consented: false, blocking_reason: null },
  clinic_payment: null,
  ...over,
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp, role: 'button' | 'checkbox' | 'radio' = 'button') => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
  await settle();
};
let client: QueryClient;
async function renderScreen() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><VisitScreen /></View></QueryClientProvider>);
  await settle();
}

beforeEach(() => jest.resetAllMocks());
afterEach(async () => {
  await cleanup();
  onlineManager.setOnline(true);
});

it('failed coverage keeps the visit and charges nothing until the box is ticked', async () => {
  mocked.fetchVisit.mockResolvedValue(visit());
  mocked.consentSelfPay.mockResolvedValue(undefined);
  await renderScreen();
  expect(screen.getByText('HMO coverage: Not covered')).toBeTruthy();
  expect(screen.getByText(/Your visit is still booked. You can pay the fee yourself or cancel./)).toBeTruthy();
  await tap('Pay the fee myself');
  expect(screen.getByText('Tick the box to agree.')).toBeTruthy();
  expect(mocked.consentSelfPay).not.toHaveBeenCalled();
  await tap('I agree to pay ₱650.00 myself at the clinic.', 'checkbox');
  await tap('Pay the fee myself');
  expect(mocked.consentSelfPay).toHaveBeenCalledWith('cov1', 65000, expect.any(String));
});

it('an unanswered agreement is resent with the same key, and a refusal is reworded', async () => {
  mocked.fetchVisit.mockResolvedValue(visit());
  mocked.consentSelfPay.mockRejectedValueOnce(new TypeError('network')).mockRejectedValueOnce(new WalkInError(409, { code: 'CONFLICT', reason_code: 'coverage_not_failed' }));
  await renderScreen();
  await tap('I agree to pay ₱650.00 myself at the clinic.', 'checkbox');
  await tap('Pay the fee myself');
  expect(screen.getByText(/We do not know whether your agreement was saved/)).toBeTruthy();
  await tap('Pay the fee myself');
  expect(mocked.consentSelfPay.mock.calls[1][2]).toBe(mocked.consentSelfPay.mock.calls[0][2]);
  expect(screen.getByText(/The clinic’s answer changed/)).toBeTruthy();
});

it('cancel shows the server outcome, needs a reason, and sends what was shown', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null, cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: { amount: 65000, currency: 'PHP' }, free_cancel_until: '2030-01-14T01:00:00Z' } }));
  mocked.cancelVisit.mockResolvedValue(undefined);
  await renderScreen();
  await tap('Cancel visit');
  expect(screen.getByText(/will open a refund request for ₱650.00. Staff must approve it/)).toBeTruthy();
  expect(screen.getByText(/Free cancellation is open until 14 January 2030, 9:00 AM/)).toBeTruthy();
  await tap('Yes, cancel it');
  expect(screen.getByText('Choose a reason.')).toBeTruthy();
  await tap('I no longer need it', 'radio');
  await tap('Yes, cancel it');
  expect(mocked.cancelVisit).toHaveBeenCalledWith('ap1', { reason: 'NO_LONGER_NEEDED', expected_refund_eligibility: 'FULL', expected_refund_by_itself: false }, expect.any(String));
  expect(screen.getByText('The visit was cancelled.')).toBeTruthy();
});

it('a changed refund outcome cancels nothing and reads again', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null }));
  mocked.cancelVisit.mockRejectedValue(new WalkInError(409, { code: 'CONFLICT', reason_code: 'refund_changed' }));
  await renderScreen();
  await tap('Cancel visit');
  await tap('Another reason', 'radio');
  await tap('Yes, cancel it');
  expect(screen.getByText(/refund outcome changed, so nothing was cancelled/)).toBeTruthy();
  expect(mocked.fetchVisit).toHaveBeenCalledTimes(3);
  expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toBeTruthy();
});

it('offers no payment or cancel when the server does not, and says when a visit is not found', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ status: 'CANCELLED', cancelled_by_party: 'CLINIC', allowed_actions: [] }));
  await renderScreen();
  expect(screen.queryByRole('button', { name: 'Cancel visit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pay the fee myself' })).toBeNull();
  await cleanup();
  mocked.fetchVisit.mockRejectedValue(new ApiError(404, {}));
  await renderScreen();
  expect(screen.getByText('We could not find that visit.')).toBeTruthy();
});

const cancelReady = async () => {
  await renderScreen();
  await tap('Cancel visit');
  await tap('Another reason', 'radio');
};

it('an unanswered cancel keeps the key, offers a check instead of "keep", and says what the check found', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null }));
  mocked.cancelVisit.mockRejectedValue(new TypeError('network'));
  await cancelReady();
  await tap('Yes, cancel it');
  expect(screen.getByText(/We do not know whether the cancellation went through/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Keep my visit' })).toBeNull();
  await tap('Yes, cancel it');
  expect(mocked.cancelVisit.mock.calls[1][2]).toBe(mocked.cancelVisit.mock.calls[0][2]);
  await tap('Check this visit');
  expect(screen.getByText('This visit is still booked: no cancellation is recorded.')).toBeTruthy();
});

it('an unanswered cancel that did go through is reported from the visit', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null }));
  mocked.cancelVisit.mockImplementation(async () => {
    mocked.fetchVisit.mockResolvedValue(visit({ coverage: null, status: 'CANCELLED', allowed_actions: [], cancellation_preview: null }));
    throw new TypeError('network');
  });
  await cancelReady();
  await tap('Yes, cancel it');
  expect(screen.getByText('The visit was cancelled.')).toBeTruthy();
  expect(screen.queryByText(/We do not know/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yes, cancel it' })).toBeNull();
});

it('"Keep my visit" during the read stays closed when the read finishes', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null }));
  await renderScreen();
  let answer!: (v: api.AppointmentDetail) => void;
  mocked.fetchVisit.mockReturnValue(new Promise((r) => { answer = r; }));
  await tap('Cancel visit');
  await tap('Keep my visit');
  await act(async () => answer(visit({ coverage: null })));
  await settle();
  expect(screen.queryByText('Cancel this visit?')).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel visit' })).toBeTruthy();
});

it('a second tap does not send twice, and a check-in in between is explained', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null }));
  let fail!: (e: unknown) => void;
  mocked.cancelVisit.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  await cancelReady();
  await tap('Yes, cancel it');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Yes, cancel it' })); });
  expect(mocked.cancelVisit).toHaveBeenCalledTimes(1);
  await act(async () => fail(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'patient_cancel_closed' })));
  await settle();
  expect(screen.getByText(/because it has started or you are checked in/)).toBeTruthy();
});

it('offers no cancel without the outcome (a doctor reading the visit)', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ cancellation_preview: null }));
  await renderScreen();
  expect(screen.queryByRole('button', { name: 'Cancel visit' })).toBeNull();
});

it('a changed fee unticks the agreement', async () => {
  mocked.fetchVisit.mockResolvedValueOnce(visit()).mockResolvedValue(visit({ fee: { amount: 80000, currency: 'PHP' } }));
  mocked.consentSelfPay.mockRejectedValue(new WalkInError(409, { code: 'CONFLICT', reason_code: 'fee_changed' }));
  await renderScreen();
  await tap('I agree to pay ₱650.00 myself at the clinic.', 'checkbox');
  await tap('Pay the fee myself');
  expect(screen.getByText(/The fee changed/)).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'I agree to pay ₱800.00 myself at the clinic.', checked: false })).toBeTruthy();
});

it('the tick does not come back after the visit moved and coverage failed again', async () => {
  mocked.fetchVisit.mockResolvedValueOnce(visit()).mockResolvedValue(visit({ starts_at: '2030-01-16T02:00:00Z' }));
  mocked.consentSelfPay.mockResolvedValue(undefined);
  await renderScreen();
  await tap('I agree to pay ₱650.00 myself at the clinic.', 'checkbox');
  await tap('Pay the fee myself');
  expect(screen.getByRole('checkbox', { name: 'I agree to pay ₱650.00 myself at the clinic.', checked: false })).toBeTruthy();
});

const open = [
  { slot_id: 'new', starts_at: '2030-01-16T02:00:00Z', ends_at: '2030-01-16T02:20:00Z', local_date: '2030-01-16', timezone: 'Asia/Manila', clinic_location_id: 'l1', doctor_service_id: 's1', service_name: 'Consultation', consultation_type: 'IN_PERSON', doctor_service_mode_id: 'm1' },
  { slot_id: 'other', starts_at: '2030-01-16T03:00:00Z', ends_at: '2030-01-16T03:20:00Z', local_date: '2030-01-16', timezone: 'Asia/Manila', clinic_location_id: 'l1', doctor_service_id: 's2', service_name: 'Other', consultation_type: 'IN_PERSON', doctor_service_mode_id: 'm2' },
];
const hold = { reservation_id: 'r1', slot_id: 'new', starts_at: '2030-01-16T02:00:00Z', ends_at: '2030-01-16T02:20:00Z', expires_at: '2030-01-10T00:10:00Z', skew: 0 };
const movedTo = { coverage: null, starts_at: hold.starts_at };
const holdNewTime = async () => {
  mocked.fetchOpenTimes.mockResolvedValue(open);
  mocked.holdSlot.mockResolvedValue(hold);
  mocked.releaseHold.mockResolvedValue(undefined);
  await renderScreen();
  await tap('Move visit');
  expect(screen.queryByRole('radio', { name: '11:00 AM' })).toBeNull();
  await tap('10:00 AM', 'radio');
  await tap('Hold this time');
};

it('moving: only the same service is offered, the hold is for the patient, and the move says the new time', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['cancel', 'reschedule'] }));
  mocked.moveVisit.mockResolvedValue(anAppointment({ starts_at: hold.starts_at }));
  await holdNewTime();
  expect(mocked.holdSlot).toHaveBeenCalledWith({ slot_id: 'new', patient_profile_id: 'p1' }, expect.any(String));
  expect(screen.getByText(/The clinic is asked to check your HMO coverage again/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel visit' })).toBeNull();
  await tap('Confirm new time');
  expect(mocked.moveVisit).toHaveBeenCalledWith('ap1', 'r1', expect.any(String));
  expect(screen.getByText('Your visit was moved to 16 January 2030, 10:00 AM (Philippine time).')).toBeTruthy();
});

it('moving: an unanswered move is read back; found moved, it says so', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.moveVisit.mockImplementation(async () => {
    mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], ...movedTo }));
    throw new TypeError('network');
  });
  await holdNewTime();
  await tap('Confirm new time');
  expect(screen.getByText(/Your visit was moved to 16 January 2030/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirm new time' })).toBeNull();
});

it('moving: unanswered and not moved keeps the key; keeping the current time releases the hold', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.moveVisit.mockRejectedValue(new TypeError('network'));
  await holdNewTime();
  await tap('Confirm new time');
  expect(screen.queryByRole('button', { name: 'Choose another time' })).toBeNull();
  await tap('Confirm new time');
  expect(mocked.moveVisit.mock.calls[1][2]).toBe(mocked.moveVisit.mock.calls[0][2]);
  await tap('Keep current time');
  expect(mocked.releaseHold).toHaveBeenCalledWith('r1');
  expect(screen.getByText('The new time was released. Your earlier request did not move this visit.')).toBeTruthy();
});

it('moving: a refusal gives the hold back and says why', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.moveVisit.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'reschedule_window_closed' }));
  await holdNewTime();
  await tap('Confirm new time');
  expect(mocked.releaseHold).toHaveBeenCalledWith('r1');
  expect(screen.getByText(/too close to the visit/)).toBeTruthy();
});

const proposal = { id: 'pr1', proposed_by: 'CLINIC' as const, starts_at: '2030-01-17T02:00:00Z', ends_at: '2030-01-17T02:20:00Z', expires_at: '2030-01-12T02:00:00Z', free_cancel_until_if_accepted: null };
const offered = (over: Partial<api.AppointmentDetail> = {}) => visit({ coverage: null, payer_type: 'SELF_PAY', reschedule_proposal: proposal, allowed_actions: ['accept_reschedule', 'decline_reschedule'], ...over });
const accepted = () => offered({ starts_at: proposal.starts_at, reschedule_proposal: null, allowed_actions: [] });

it('a proposal is read again before accepting, and accepting moves the visit', async () => {
  mocked.fetchVisit.mockResolvedValue(offered());
  mocked.answerProposal.mockResolvedValue(anAppointment({ starts_at: proposal.starts_at }));
  await renderScreen();
  await tap('Accept new time');
  mocked.fetchVisit.mockResolvedValueOnce(offered()).mockResolvedValue(accepted());
  await tap('Yes, accept new time');
  expect(mocked.answerProposal).toHaveBeenCalledWith('ap1', 'pr1', 'accept', expect.any(String));
  expect(screen.getByText(/Your visit was moved to 17 January 2030/)).toBeTruthy();
});

it('a proposal withdrawn before the accept is sent nothing', async () => {
  mocked.fetchVisit.mockResolvedValue(offered());
  await renderScreen();
  await tap('Accept new time');
  mocked.fetchVisit.mockResolvedValue(offered({ reschedule_proposal: null, allowed_actions: [] }));
  await tap('Yes, accept new time');
  expect(mocked.answerProposal).not.toHaveBeenCalled();
  expect(screen.getByText(/This proposed time is no longer open/)).toBeTruthy();
});

it('an unanswered decline is resent with the same key, and a settled one is not claimed', async () => {
  mocked.fetchVisit.mockResolvedValue(offered());
  mocked.answerProposal.mockRejectedValueOnce(new TypeError('network')).mockRejectedValueOnce(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'proposal_closed' }));
  await renderScreen();
  await tap('Decline');
  await tap('Yes, decline it');
  expect(screen.getByText(/We do not know whether your answer was received/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  await tap('Yes, decline it');
  expect(mocked.answerProposal.mock.calls[1][3]).toBe(mocked.answerProposal.mock.calls[0][3]);
  expect(screen.getByText(/We could not tell whether your earlier answer went through/)).toBeTruthy();
});

/** The phone drops off the network during the read; the query library would hold a paused read until reconnect. */
const dropSignal = () =>
  mocked.fetchVisit.mockImplementationOnce(async () => {
    onlineManager.setOnline(false);
    throw new TypeError('network');
  });
const reconnect = async () => {
  await act(async () => onlineManager.setOnline(true));
  await settle();
};

it('an accept whose check loses the connection fails at once and is never sent later', async () => {
  mocked.fetchVisit.mockResolvedValue(offered());
  await renderScreen();
  await tap('Accept new time');
  dropSignal();
  await tap('Yes, accept new time');
  expect(screen.getByText('We could not check the proposed time, so nothing was sent. Try again.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Go back' })).toBeEnabled();
  await reconnect();
  expect(mocked.answerProposal).not.toHaveBeenCalled();
});

it('the first "Accept new time" read also fails at once offline', async () => {
  mocked.fetchVisit.mockResolvedValue(offered());
  await renderScreen();
  dropSignal();
  await tap('Accept new time');
  expect(screen.getByText('We could not check the proposed time, so nothing was sent. Try again.')).toBeTruthy();
  await reconnect();
  expect(screen.queryByText('Accept this new time?')).toBeNull();
});

it('consent and cancel do not wait on a held read after their write', async () => {
  mocked.fetchVisit.mockResolvedValue(visit());
  mocked.consentSelfPay.mockResolvedValue(undefined);
  await renderScreen();
  await tap('I agree to pay ₱650.00 myself at the clinic.', 'checkbox');
  dropSignal();
  await tap('Pay the fee myself');
  expect(screen.getByRole('button', { name: 'Pay the fee myself' })).toBeEnabled();
  await reconnect();
  expect(mocked.consentSelfPay).toHaveBeenCalledTimes(1);
});

it('says why when the open offer is withdrawn or replaced under the step', async () => {
  for (const [next, words] of [
    [offered({ reschedule_proposal: null, allowed_actions: [] }), /This proposed time is no longer open/],
    [offered({ reschedule_proposal: { ...proposal, id: 'pr2' } }), /The proposed time changed while you were looking/],
  ] as const) {
    mocked.fetchVisit.mockResolvedValue(offered());
    await renderScreen();
    await tap('Decline');
    mocked.fetchVisit.mockResolvedValue(next);
    // Any later read, here the one a focus or a hint would make.
    await act(async () => { await client.refetchQueries(); });
    await settle();
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText('Decline this new time?')).toBeNull();
    await cleanup();
  }
});

it('a visit cancelled while a time is held closes the move, releases the hold and says why', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  await holdNewTime();
  mocked.fetchVisit.mockResolvedValue(visit({ status: 'CANCELLED', allowed_actions: [], coverage: null }));
  await act(async () => { await client.refetchQueries(); });
  await settle();
  await settle();
  expect(mocked.releaseHold).toHaveBeenCalledWith('r1');
  expect(screen.getByText(/can no longer be moved here/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirm new time' })).toBeNull();
});

it('a hold answered after the screen is gone is released; an unanswered one is asked again to release it', async () => {
  for (const lost of [false, true]) {
    jest.resetAllMocks();
    mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
    mocked.fetchOpenTimes.mockResolvedValue(open);
    mocked.releaseHold.mockResolvedValue(undefined);
    let answer!: () => void;
    mocked.holdSlot.mockReturnValueOnce(new Promise((resolve, reject) => { answer = () => (lost ? reject(new TypeError('network')) : resolve(hold)); })).mockResolvedValue(hold);
    await renderScreen();
    await tap('Move visit');
    await tap('10:00 AM', 'radio');
    await tap('Hold this time');
    await cleanup();
    await act(async () => answer());
    await settle();
    expect(mocked.releaseHold).toHaveBeenCalledWith('r1');
    if (lost) expect(mocked.holdSlot.mock.calls[1][1]).toBe(mocked.holdSlot.mock.calls[0][1]);
  }
});

it('a partial refund keeps the reservation fee, has no free-cancel line, and sends PARTIAL again after refund_changed', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null, cancellation_preview: { refund_eligibility: 'PARTIAL', refund_request_amount: { amount: 45000, currency: 'PHP' }, free_cancel_until: null } }));
  mocked.cancelVisit.mockRejectedValueOnce(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'refund_changed' })).mockResolvedValue(undefined);
  await renderScreen();
  await tap('Cancel visit');
  expect(screen.getByText('The reservation fee is not returned. Cancelling will open a refund request for ₱450.00. Staff must approve it before any money is returned.')).toBeTruthy();
  expect(screen.queryByText(/Free cancellation/)).toBeNull();
  await tap('I no longer need it', 'radio');
  await tap('Yes, cancel it');
  expect(screen.getByText(/The refund outcome changed, so nothing was cancelled/)).toBeTruthy();
  await tap('Yes, cancel it');
  expect(mocked.cancelVisit.mock.calls[1][1]).toStrictEqual({ reason: 'NO_LONGER_NEEDED', expected_refund_eligibility: 'PARTIAL', expected_refund_by_itself: false });
});

it('moving: an answer refused for changed access is treated as unanswered', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.moveVisit.mockRejectedValue(new ApiError(403, { code: 'IDEMPOTENCY_AUTHORITY_CHANGED' as never }));
  await holdNewTime();
  await tap('Confirm new time');
  expect(screen.getByText(/We could not tell whether your earlier request moved this visit/)).toBeTruthy();
});

it('moving says what it changes about free cancellation, and Home shows with nothing behind', async () => {
  // A paid visit with a free-cancel time before its start: moving can end it.
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null, payer_type: 'SELF_PAY', cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: { amount: 65000, currency: 'PHP' }, free_cancel_until: '2030-01-14T01:00:00Z' } }));
  await holdNewTime();
  expect(screen.getByText(/Free cancellation is counted from the new time/)).toBeTruthy();
  await tap('Home');
  expect(router.dismissTo).toHaveBeenCalledWith('/');
});

it('a hold that ends says so instead of still showing "held until"', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.fetchOpenTimes.mockResolvedValue(open);
  mocked.holdSlot.mockResolvedValue({ ...hold, expires_at: new Date(Date.now() + 500).toISOString() });
  await renderScreen();
  await tap('Move visit');
  await tap('10:00 AM', 'radio');
  await tap('Hold this time');
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  expect(screen.getByText('Your hold on this time has ended. Please choose a time again.')).toBeTruthy();
});

const paidOffer = (until: string) => offered({ reschedule_proposal: { ...proposal, free_cancel_until_if_accepted: until } });

it('a proposal says when free cancellation would apply, and a changed rule is read again first', async () => {
  mocked.fetchVisit.mockResolvedValue(paidOffer('2030-01-16T02:00:00Z'));
  await renderScreen();
  await tap('Accept new time');
  expect(screen.getByText(/free cancellation applies until 16 January 2030, 10:00 AM/)).toBeTruthy();
  mocked.fetchVisit.mockResolvedValue(paidOffer('2030-01-15T02:00:00Z'));
  await tap('Yes, accept new time');
  expect(screen.getByText(/What happens if you accept has changed.*Nothing was sent\./)).toBeTruthy();
  expect(mocked.answerProposal).not.toHaveBeenCalled();
});

it('an unanswered accept keeps the key, and after a changed rule does not say nothing was sent', async () => {
  mocked.fetchVisit.mockResolvedValue(paidOffer('2030-01-16T02:00:00Z'));
  mocked.answerProposal.mockRejectedValue(new TypeError('network'));
  await renderScreen();
  await tap('Accept new time');
  await tap('Yes, accept new time');
  expect(screen.getByText(/We do not know whether your visit was moved/)).toBeTruthy();
  await tap('Yes, accept new time');
  expect(mocked.answerProposal.mock.calls[1][3]).toBe(mocked.answerProposal.mock.calls[0][3]);
  mocked.fetchVisit.mockResolvedValue(paidOffer('2030-01-15T02:00:00Z'));
  await tap('Yes, accept new time');
  expect(screen.getByText(/What happens if you accept has changed.*We do not know whether your earlier request moved/)).toBeTruthy();
  expect(screen.queryByText(/Nothing was sent/)).toBeNull();
});

const chooseTime = async () => {
  mocked.fetchOpenTimes.mockResolvedValue(open);
  mocked.releaseHold.mockResolvedValue(undefined);
  await renderScreen();
  await tap('Move visit');
  await tap('10:00 AM', 'radio');
};

it('an unanswered hold is retried with the same key, and a refused one says why', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.holdSlot.mockRejectedValueOnce(new TypeError('network')).mockRejectedValueOnce(new ApiError(422, { errors: { slot_id: ['You already have 2 times on hold.'] } }));
  await chooseTime();
  await tap('Hold this time');
  expect(screen.getByText(/We do not know whether the time was held/)).toBeTruthy();
  await tap('Try again');
  expect(mocked.holdSlot.mock.calls[1][1]).toBe(mocked.holdSlot.mock.calls[0][1]);
  expect(screen.getByText('You already have 2 times on hold.')).toBeTruthy();
});

it('leaving with a time held releases it', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  await holdNewTime();
  await cleanup();
  expect(mocked.releaseHold).toHaveBeenCalledWith('r1');
});

it('"Keep current time" refused because the visit had moved says it moved', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], coverage: null }));
  mocked.moveVisit.mockRejectedValue(new TypeError('network'));
  await holdNewTime();
  await tap('Confirm new time');
  mocked.releaseHold.mockRejectedValue(new ApiError(422, {}));
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], ...movedTo }));
  await tap('Keep current time');
  expect(screen.getByText(/Your visit was moved to 16 January 2030/)).toBeTruthy();
});

it('moving a dependent’s visit holds for that person, and an agreement to pay is said to stay', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ allowed_actions: ['reschedule'], patient: { id: 'p2', first_name: 'Ben', last_name: 'Reyes' }, coverage: { id: 'cov1', status: 'REJECTED', loa_required: null, checked_at: null, self_pay_consented: true, blocking_reason: null } }));
  await holdNewTime();
  expect(mocked.holdSlot).toHaveBeenCalledWith({ slot_id: 'new', patient_profile_id: 'p2' }, expect.any(String));
  expect(screen.getByText(/Your agreement to pay the fee yourself stays in place/)).toBeTruthy();
});

it.each([false, true])('shows no payment panel on an HMO visit (agreed to pay: %s): that fee is paid at the clinic', async (agreed) => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: { id: 'cov1', status: 'REJECTED', loa_required: null, checked_at: null, self_pay_consented: agreed, blocking_reason: null } }));
  await renderScreen();
  expect(screen.queryByText('payment panel')).toBeNull();
});

it('shows the payment panel on a self-pay visit with a fee', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null }));
  await renderScreen();
  expect(screen.getByText('payment panel')).toBeTruthy();
});

it('says why coverage cannot be confirmed, and leaves the visit booked', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: { id: 'cov1', status: 'PENDING', loa_required: null, checked_at: null, self_pay_consented: false, blocking_reason: { code: 'membership_not_valid_on_date', message: 'The card is not valid on the visit date.' } } }));
  await renderScreen();
  expect(screen.getByText(/cannot be confirmed for this visit as it stands\. The card is not valid on the visit date\. Contact the clinic/)).toBeTruthy();
  expect(screen.getByText(/Your visit is still booked/)).toBeTruthy();
});

it('tells the patient what to show at the desk, offers no self check-in, and shows the desk check-in after a refresh', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null }));
  await renderScreen();
  expect(screen.getByText('MC-TEST-0001')).toBeTruthy();
  expect(screen.getByText(/You cannot check in from the app/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check in' })).toBeNull();
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null, status: 'CHECKED_IN', checked_in_at: '2030-01-15T00:50:00Z' }));
  await tap('Refresh check-in status');
  expect(screen.getByText(/Checked in on .* Wait for the clinic to call you/)).toBeTruthy();
});

it.each([
  ['an online visit', { location: null, consultation_type: 'ONLINE' as const }],
  ['a visit waiting for a new time', { needs_rescheduling: true }],
  ['a cancelled visit', { status: 'CANCELLED' as const }],
])('gives no desk instructions for %s', async (_, over) => {
  mocked.fetchVisit.mockResolvedValue(visit(over));
  await renderScreen();
  expect(screen.queryByText('Check-in')).toBeNull();
});

it('words an ended reservation by the server clock, not the phone', async () => {
  const hold = new Date(Date.now() + 3_600_000).toISOString();
  mocked.fetchVisit.mockResolvedValue(visit({ status: 'PENDING_PAYMENT', payer_type: 'SELF_PAY', coverage: null, hold_expires_at: hold, skew: 7_200_000 }));
  await renderScreen();
  expect(screen.getByText(/The reservation ended at/)).toBeTruthy();
});

it('says what a check-in refresh found, beside its button', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null }));
  await renderScreen();
  await tap('Refresh check-in status');
  expect(screen.getByText('The clinic has not recorded your check-in yet.')).toBeTruthy();
  mocked.fetchVisit.mockRejectedValue(new TypeError('network'));
  await tap('Refresh check-in status');
  expect(screen.getByText('We could not check just now. Try again.')).toBeTruthy();
});

it('drops the desk instructions once the visit time has passed by the server clock', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ payer_type: 'SELF_PAY', coverage: null, skew: Date.parse('2030-01-16T00:00:00Z') - Date.now() }));
  await renderScreen();
  expect(screen.getByText('The time of this visit has passed. Contact the clinic.')).toBeTruthy();
  expect(screen.queryByText(/show this reference at the desk/)).toBeNull();
});

const soon = () => new Date(Date.now() + 300).toISOString();
const pass = () => act(async () => { await new Promise((r) => setTimeout(r, 500)); });

it('a request left open past its deadline stops saying the clinic has time', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ status: 'PENDING_CONFIRMATION', payer_type: 'SELF_PAY', coverage: null, confirm_by: soon() }));
  await renderScreen();
  expect(screen.getByText(/The clinic has until/)).toBeTruthy();
  await pass();
  expect(screen.queryByText(/The clinic has until/)).toBeNull();
  expect(screen.getByText(/The clinic had until/)).toBeTruthy();
});

it('judges the deadline by the server’s clock', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ status: 'PENDING_CONFIRMATION', payer_type: 'SELF_PAY', coverage: null, confirm_by: new Date(Date.now() + 60_000).toISOString(), skew: 3_600_000 }));
  await renderScreen();
  expect(screen.getByText(/The clinic had until/)).toBeTruthy();
});

/** check-fees26 N-3: staff waived the fee, then the patient's money arrived. The visit reads as one paid at the clinic. */
const waived = () => visit({ allowed_actions: ['cancel', 'reschedule'], coverage: null, payer_type: 'SELF_PAY', due_at_clinic: { amount: 65000, currency: 'PHP' } });
const NOTHING_PAID = /You did not pay anything online|Nothing was paid online/;
const NEUTRAL = 'Cancelling will not open a refund request. If you have paid, contact the clinic.';

it.each([
  ['money received', () => Promise.resolve(aPayment({ status: 'PAID', paid_at: '2030-01-10T00:00:00Z', appointment_status: 'CONFIRMED' }))],
  ['money finance is checking', () => Promise.resolve(aPayment({ status: 'PENDING', under_review: true }))],
  ['a payment that could not be read', () => Promise.reject(new TypeError('network'))],
])('never says nothing was paid online with %s', async (_, read) => {
  mocked.fetchVisit.mockResolvedValue(waived());
  mocked.fetchPayment.mockImplementation(read);
  await holdNewTime();
  expect(screen.queryByText(NOTHING_PAID)).toBeNull();
  await tap('Keep current time');
  await tap('Cancel visit');
  expect(screen.getByText(NEUTRAL)).toBeTruthy();
  expect(screen.queryByText(NOTHING_PAID)).toBeNull();
});

it.each([
  ['no payment was ever started', null],
  ['the payment ended without money', aPayment({ status: 'CANCELLED', appointment_status: 'CONFIRMED' })],
])('still says nothing was paid where %s', async (_, payment) => {
  mocked.fetchVisit.mockResolvedValue(waived());
  mocked.fetchPayment.mockResolvedValue(payment);
  await holdNewTime();
  expect(screen.getByText('Nothing was paid online for this visit. Moving does not change that: you pay at the clinic.')).toBeTruthy();
  await tap('Keep current time');
  await tap('Cancel visit');
  expect(screen.getByText('You did not pay anything online, so there is nothing to refund.')).toBeTruthy();
});

it('says no online payment was received only when the payment read agrees', async () => {
  mocked.fetchVisit.mockResolvedValue(visit({ coverage: null, payer_type: 'SELF_PAY', due_at_clinic: { amount: 45000, currency: 'PHP' }, paid_online: { amount: 0, currency: 'PHP' }, due_online: { amount: 0, currency: 'PHP' } }));
  mocked.fetchPayment.mockResolvedValue(aPayment({ status: 'REFUNDED', paid_at: '2030-01-10T00:00:00Z', appointment_status: 'CONFIRMED' }));
  await renderScreen();
  await tap('Cancel visit');
  expect(screen.getByText(NEUTRAL)).toBeTruthy();
  expect(screen.queryByText(/We have not received an online payment/)).toBeNull();
});
