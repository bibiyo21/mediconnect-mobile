/** Paying a self-pay visit: consent, safe retries, and only the server's word on money. Synthetic data only. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import type { AppointmentDetail } from '@/features/appointments/api';
import { WalkInError } from '@/features/walkins/api';
import * as api from '../api';
import { PAY_UNAVAILABLE, PAY_UNKNOWN } from '../copy';
import { PaymentPanel } from '../PaymentPanel';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('../api', () => ({ fetchPayment: jest.fn(), startPayment: jest.fn() }));

const mocked = jest.mocked(api);
const soon = () => new Date(Date.now() + 600_000).toISOString();
const visit = (over: object = {}) =>
  ({ id: 'ap1', status: 'PENDING_PAYMENT', payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: soon(), allowed_actions: ['pay', 'cancel'], doctor: { id: 'd1' }, ...over }) as unknown as AppointmentDetail;
const payment = (over: object = {}) =>
  ({ id: 'p1', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, status: 'PENDING', appointment_status: 'PENDING_PAYMENT', expires_at: soon(), next_action: { type: 'REDIRECT', url: 'https://fake-gateway.invalid/checkout/x' }, refund: null, ...over }) as unknown as api.Payment;

let client: QueryClient;
const reload = jest.fn();
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mocked.fetchPayment.mockResolvedValue(null);
  reload.mockResolvedValue(undefined);
});
afterEach(async () => {
  await cleanup();
  client.clear();
  onlineManager.setOnline(true);
  jest.resetAllMocks();
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));
const show = async (v = visit(), more: { offline?: boolean; blocked?: boolean } = {}) => {
  const tree = (next: AppointmentDetail) => (
    <QueryClientProvider client={client}>
      <PaymentPanel visit={next} offline={more.offline ?? false} reload={reload} blocked={more.blocked ?? false} />
    </QueryClientProvider>
  );
  const view = await render(tree(v));
  await settle();
  return async (next: AppointmentDetail) => {
    await view.rerender(tree(next));
    await settle();
  };
};
const press = async (name: string, role: 'button' | 'radio' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
  });
  await settle();
};
const PAY = 'Continue to pay ₱650.00';

it('starts nothing until the patient chooses how and presses the amount', async () => {
  await show();
  expect(screen.getByText('Amount: ₱650.00')).toBeTruthy();
  expect(screen.getByText(/Time left to pay: about/)).toBeTruthy();
  await press(PAY);
  expect(screen.getByText('Choose how to pay.')).toBeTruthy();
  expect(mocked.startPayment).not.toHaveBeenCalled();
});

it('opens the provider page, then believes only the server', async () => {
  const rerender = await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    return payment();
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(mocked.startPayment).toHaveBeenCalledWith('ap1', 'GCASH', expect.any(String));
  expect(reload).toHaveBeenCalled();
  await press('Open payment page');
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://fake-gateway.invalid/checkout/x', { windowFeatures: 'noopener=yes,noreferrer=yes' });
  // Closed without paying: still open, nothing claimed.
  expect(screen.getByText('Your GCash payment of ₱650.00 is not confirmed yet.')).toBeTruthy();

  mocked.fetchPayment.mockResolvedValue(payment({ status: 'PAID', appointment_status: 'CONFIRMED', next_action: null }));
  await press('Check payment status');
  expect(screen.getByText(/Your visit is confirmed/)).toBeTruthy();
  await rerender(visit({ status: 'CONFIRMED', allowed_actions: ['cancel'], hold_expires_at: null }));
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
  expect(screen.queryByText(/Time left/)).toBeNull();
});

it('retries an unanswered start with the same key, and a new try after a failure with a new one', async () => {
  await show();
  mocked.startPayment.mockRejectedValue(new TypeError('Network request failed'));
  await press('Maya', 'radio');
  await press(PAY);
  expect(screen.getByText(PAY_UNKNOWN)).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'GCash' }).props.accessibilityState.disabled).toBe(true);
  await press('Try again');
  const [first, second] = mocked.startPayment.mock.calls;
  expect(second[2]).toBe(first[2]);

  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment({ method: 'MAYA', status: 'FAILED', next_action: null }));
    return payment({ method: 'MAYA', status: 'FAILED', next_action: null });
  });
  await press('Try again');
  await act(() => client.refetchQueries());
  await settle();
  expect(screen.getByText('The payment did not go through. Your visit is not confirmed.')).toBeTruthy();
  await press(PAY);
  expect(mocked.startPayment.mock.calls[3][2]).not.toBe(first[2]);
});

it.each([
  [new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', message: 'x', reason_code: 'payment_in_progress' }), /another method is already in progress/],
  [new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', message: 'x', reason_code: 'hold_expired' }), /can no longer be paid for/],
  [new WalkInError(503, { code: 'DEPENDENCY_UNAVAILABLE', message: 'x' }), PAY_UNAVAILABLE],
])('says why a payment was refused (%#)', async (error, text) => {
  await show();
  mocked.startPayment.mockRejectedValue(error);
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText(text)).toBeTruthy();
});

it('does not open a link that is not https', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ next_action: { type: 'DEEP_LINK', url: 'gcash://pay' } }));
  await show();
  expect(screen.getByText(/cannot open this payment link/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('offers to book again once the hold is over and nothing was paid', async () => {
  await show(visit({ status: 'EXPIRED', allowed_actions: [], hold_expires_at: '2020-01-01T00:00:00Z' }));
  expect(screen.getByRole('button', { name: 'Book a new time' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});

it('words the refund of a cancelled visit and warns off an open payment on one', async () => {
  const refund = { status: 'REQUESTED', reason_code: 'PATIENT_CANCELLATION', amount: { amount: 65000, currency: 'PHP' } };
  mocked.fetchPayment.mockResolvedValue(payment({ status: 'PAID', appointment_status: 'CANCELLED', next_action: null, refund }));
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.getByText(/waits for staff approval. No money has been returned yet/)).toBeTruthy();
  await cleanup();
  client.clear();
  mocked.fetchPayment.mockResolvedValue(payment({ appointment_status: 'CANCELLED' }));
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.getByText(/Do not pay on the provider's page/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('shows nothing for a cancelled visit that never had a payment', async () => {
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.queryByText('Payment')).toBeNull();
});

it('cannot start offline, and offers nothing beside another open action', async () => {
  await show(visit(), { offline: true });
  expect(screen.getByRole('button', { name: PAY }).props.accessibilityState.disabled).toBe(true);
  await cleanup();
  await show(visit(), { blocked: true });
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});
