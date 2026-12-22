/** Doctor earnings, read only (6M-6). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { fetchEarnings, fetchPayouts, peso } from '@/features/earnings/api';
import Earnings from '../earnings';

jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/earnings/api', () => ({ ...jest.requireActual('@/features/earnings/api'), fetchEarnings: jest.fn(), fetchPayouts: jest.fn() }));

const renderScreen = async () =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}><View><Earnings /></View></QueryClientProvider>);
afterEach(async () => { await cleanup(); });

it('writes centavos as pesos', () => {
  expect([0, 5, 65000, 123456789].map((amount) => peso({ amount }))).toEqual(['₱0.00', '₱0.05', '₱650.00', '₱1,234,567.89']);
});

it('shows the ready amount, the masked account and the empty payout list', async () => {
  jest.mocked(fetchEarnings).mockResolvedValue({
    withdrawable: { amount: 150000, currency: 'PHP', completed: 150000, kept: 0 }, minimum_amount: { amount: 50000, currency: 'PHP' }, hold_days_after_completion: 3,
    account: { method: 'BANK', bank_code: 'TEST', account_name: 'Synthetic Doctor', last4: '0000', masked_number: '****0000', verification_status: 'PENDING' },
  });
  jest.mocked(fetchPayouts).mockResolvedValue({ items: [], next: null });
  await renderScreen();
  expect(await screen.findByText('₱1,500.00')).toBeTruthy();
  expect(screen.getByText('Paid to TEST, Synthetic Doctor, ****0000')).toBeTruthy();
  expect(screen.getByText(/waiting to be checked/)).toBeTruthy();
  expect(screen.getByText('You have no payouts yet.')).toBeTruthy();
});

it('says when the earnings could not be read', async () => {
  jest.mocked(fetchEarnings).mockRejectedValue(new TypeError('x'));
  jest.mocked(fetchPayouts).mockRejectedValue(new TypeError('x'));
  await renderScreen();
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
});
