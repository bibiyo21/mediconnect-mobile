/** One visit: cancel with the server's outcome, and paying yourself only after an explicit tick. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import { WalkInError } from '@/features/walkins/api';
import VisitScreen from '../[id]';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({ id: 'ap1' }) }));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisit: jest.fn(), cancelVisit: jest.fn(), consentSelfPay: jest.fn() }));

const mocked = api as unknown as Record<string, jest.Mock>;

const visit = (over: Partial<api.AppointmentDetail> = {}): api.AppointmentDetail => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: 'p1', first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Test Doctor' }, location: { id: 'l1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Test Clinic' },
  service: { id: 's1', name: 'Consultation' }, payer_type: 'HMO', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, history: [], allowed_actions: ['cancel'], reschedule_proposal: null, doctor_service_mode_id: 'm1',
  cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: '2030-01-14T01:00:00Z' },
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

beforeEach(() => jest.clearAllMocks());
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
