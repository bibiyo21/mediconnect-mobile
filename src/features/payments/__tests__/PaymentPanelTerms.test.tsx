/** Payment panel with the clinic's terms: the amount asked is the server's online part. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '../api';
import { PaymentPanel } from '../PaymentPanel';
import { anAppointment, aPayment } from '../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]) }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: () => false }));
jest.mock('../api', () => ({ fetchPayment: jest.fn(), startPayment: jest.fn(), cancelPayment: jest.fn() }));

const php = (amount: number) => ({ amount, currency: 'PHP' });
let client: QueryClient;
async function show(visit: Parameters<typeof anAppointment>[0]) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><PaymentPanel visit={anAppointment(visit)} offline={false} reload={async () => undefined} blocked={false} /></View></QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
beforeEach(() => jest.mocked(api.fetchPayment).mockResolvedValue(null));
afterEach(async () => {
  await cleanup();
  client.clear();
});

it('asks the reservation fee alone', async () => {
  await show({ status: 'PENDING_PAYMENT', allowed_actions: ['pay'], hold_expires_at: '2030-01-15T00:00:00Z', due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) });
  expect(screen.getByText('Amount: ₱200.00')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Continue to pay ₱200.00' })).toBeTruthy();
});

it('shows no payment card for an unanswered request that was to be paid at the clinic', async () => {
  await show({ status: 'EXPIRED', due_at_clinic: php(0) });
  expect(screen.queryByText('Payment')).toBeNull();
  expect(screen.queryByText('The reserved time has ended.')).toBeNull();
});

it('still shows money that arrived for such a visit', async () => {
  jest.mocked(api.fetchPayment).mockResolvedValue(aPayment({ status: 'PAID', appointment_status: 'CANCELLED', amount: php(20000) }));
  await show({ status: 'CANCELLED', due_at_clinic: php(0) });
  expect(screen.getByText(/We received your GCash payment of ₱200\.00/)).toBeTruthy();
});

it('shows no amount where the money is due at the clinic and nothing is due online (check-fees26 N-4)', async () => {
  jest.mocked(api.fetchPayment).mockResolvedValue(aPayment({ status: 'PAID', appointment_status: 'CONFIRMED', amount: php(20000), refund: { status: 'REQUESTED', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: php(20000) } }));
  await show({ status: 'CONFIRMED', due_at_clinic: php(65000) });
  expect(screen.getByText(/We received your GCash payment of ₱200\.00/)).toBeTruthy();
  expect(screen.queryByText(/^Amount:/)).toBeNull();
});
