/** One visit: cancel with the server's outcome, and paying yourself only after an explicit tick. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import * as booking from '@/features/booking/api';
import * as scheduling from '@/features/scheduling/api';
import { WalkInError } from '@/features/walkins/api';
import VisitScreen from '../[id]';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }, useLocalSearchParams: () => ({ id: 'ap1' }) }));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisit: jest.fn(), cancelVisit: jest.fn(), consentSelfPay: jest.fn(), moveVisit: jest.fn(), answerProposal: jest.fn() }));
jest.mock('@/features/booking/api', () => ({ ...jest.requireActual('@/features/booking/api'), holdSlot: jest.fn(), releaseHold: jest.fn() }));
jest.mock('@/features/scheduling/api', () => ({ ...jest.requireActual('@/features/scheduling/api'), fetchOpenTimes: jest.fn() }));

const mocked = { ...api, ...booking, ...scheduling } as unknown as Record<string, jest.Mock>;

const visit = (over: Partial<api.AppointmentDetail> = {}): api.AppointmentDetail => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: 'p1', first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Test Doctor' }, location: { id: 'l1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Test Clinic' },
  service: { id: 's1', name: 'Consultation' }, payer_type: 'HMO', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, history: [], allowed_actions: ['cancel'], reschedule_proposal: null, doctor_service_mode_id: 'm1',
  cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null },
  coverage: { id: 'cov1', status: 'REJECTED', loa_required: null, checked_at: null, self_pay_consented: false },
  ...over,
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (name: string | RegExp, role: 'button' | 'checkbox' | 'radio' = 'button') => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
  await settle();
};
async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><VisitScreen /></View></QueryClientProvider>);
  await settle();
}

beforeEach(() => jest.resetAllMocks());
afterEach(async () => { await cleanup(); });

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
  expect(mocked.cancelVisit).toHaveBeenCalledWith('ap1', { reason: 'NO_LONGER_NEEDED', expected_refund_eligibility: 'FULL' }, expect.any(String));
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
const hold = { reservation_id: 'r1', slot_id: 'new', starts_at: '2030-01-16T02:00:00Z', ends_at: '2030-01-16T02:20:00Z', expires_at: '2030-01-10T00:10:00Z' };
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
  mocked.moveVisit.mockResolvedValue({ starts_at: hold.starts_at });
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
  mocked.answerProposal.mockResolvedValue({ starts_at: proposal.starts_at });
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
