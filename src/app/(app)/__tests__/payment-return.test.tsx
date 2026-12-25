/** The return page after a paid request: waiting, ended, and a waived fee. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as appointments from '@/features/appointments/api';
import * as payments from '@/features/payments/api';
import PaymentReturn from '../payments/return';
import { anAppointment, aPayment } from '../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) } }));
jest.mock('expo-web-browser', () => ({ dismissBrowser: jest.fn(async () => undefined) }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisit: jest.fn() }));
jest.mock('@/features/payments/api', () => ({ fetchLatestPayment: jest.fn() }));

const fetchVisit = jest.mocked(appointments.fetchVisit);
const fetchLatestPayment = jest.mocked(payments.fetchLatestPayment);
const php = (amount: number) => ({ amount, currency: 'PHP' });
let client: QueryClient;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><PaymentReturn /></View></QueryClientProvider>);
  await act(() => new Promise((done) => setTimeout(done, 10)));
}
afterEach(async () => {
  await cleanup();
  client.clear();
});

it.each([
  [{ status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED' }, 'The clinic declined this request. You do not have a visit. The money you paid was returned.', 'Visit: Declined by the clinic'],
  [{ status: 'EXPIRED', expiry_reason: 'PAYMENT_TOO_LATE_FOR_CLINIC' }, 'Your payment came too late for the clinic to answer before the visit, so this request ended. You do not have a visit. The money you paid was returned.', 'Visit: Paid too late'],
] as const)('return page: a paid request that ended (%o)', async (over, sentence, label) => {
  jest.mocked(fetchLatestPayment).mockResolvedValue(aPayment({ status: 'REFUNDED', appointment_status: over.status, expiry_reason: 'expiry_reason' in over ? over.expiry_reason : undefined, refund: { status: 'SUCCEEDED', reason_code: 'BOOKING_NOT_APPROVED', amount: php(20000) } }));
  jest.mocked(fetchVisit).mockResolvedValue(anAppointment(over));
  await show();
  expect(await screen.findByText(sentence)).toBeTruthy();
  expect(screen.getByText(label)).toBeTruthy();
});

it('return page: a paid request that waits, and a waived fee', async () => {
  jest.mocked(fetchLatestPayment).mockResolvedValue(aPayment({ status: 'PAID', appointment_status: 'PENDING_CONFIRMATION' }));
  jest.mocked(fetchVisit).mockResolvedValue(anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', paid_online: php(65000) }));
  await show();
  expect(await screen.findByText(/^We received your payment\. Your visit is not confirmed yet\./)).toBeTruthy();
  await cleanup();
  client.clear();
  jest.mocked(fetchLatestPayment).mockResolvedValue(aPayment({ status: 'PAID', appointment_status: 'CONFIRMED', refund: { status: 'REQUESTED', reason_code: 'DUPLICATE_PAYMENT', amount: php(20000) } }));
  jest.mocked(fetchVisit).mockResolvedValue(anAppointment({ reservation_fee_waived_by_clinic: true }));
  await show();
  expect(await screen.findByText('The clinic waived the reservation fee. You pay at the clinic.')).toBeTruthy();
});
