/** Doctor earnings, read only (6M-6). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { fetchEarnings, fetchPayouts, peso } from '@/features/earnings/api';
import Earnings from '../earnings';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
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
    withdrawable: { amount: 150000, currency: 'PHP', completed: 120000, kept: 30000 }, on_hold: { amount: 20000, currency: 'PHP' }, open_refunds: { amount: 65000, currency: 'PHP' }, minimum_amount: { amount: 50000, currency: 'PHP' }, hold_days_after_completion: 3,
    account: { method: 'BANK', bank_code: 'TEST', account_name: 'Synthetic Doctor', last4: '0000', masked_number: '•••• 0000', verification_status: 'PENDING' },
  });
  jest.mocked(fetchPayouts).mockResolvedValue({ items: [], next: null });
  await renderScreen();
  expect(await screen.findByText('₱1,500.00')).toBeTruthy();
  expect(screen.getByText('Payouts go to TEST, Synthetic Doctor, •••• 0000')).toBeTruthy();
  expect(screen.getByText('From completed visits: ₱1,200.00. Kept from cancelled or missed visits: ₱300.00.')).toBeTruthy();
  expect(screen.getByText(/open refund is held until the refund is finished/)).toBeTruthy();
  expect(screen.getByText(/waiting to be checked/)).toBeTruthy();
  expect(screen.getByText('Not ready yet: ₱200.00, from visits completed, cancelled or missed less than 3 days ago.')).toBeTruthy();
  expect(screen.getByText(/^Held for open refunds: ₱650.00/)).toBeTruthy();
  expect(screen.getByText('You have no payouts yet.')).toBeTruthy();
});

it('says when the earnings could not be read', async () => {
  jest.mocked(fetchEarnings).mockRejectedValue(new TypeError('x'));
  jest.mocked(fetchPayouts).mockRejectedValue(new TypeError('x'));
  await renderScreen();
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
});

const summary = { withdrawable: { amount: 0, currency: 'PHP', completed: 0, kept: 0 }, on_hold: { amount: 0, currency: 'PHP' }, open_refunds: { amount: 0, currency: 'PHP' }, minimum_amount: { amount: 50000, currency: 'PHP' }, hold_days_after_completion: 3, account: null };

it.each([['FAILED', 'Failed'], ['CANCELLED', 'Cancelled']] as const)('a %s payout shows its state and no bank reference', async (status, label) => {
  jest.mocked(fetchEarnings).mockResolvedValue(summary);
  jest.mocked(fetchPayouts).mockResolvedValue({ items: [{ id: 'p1', status, amount: { amount: 90000, currency: 'PHP' }, account: null, created_at: '2026-12-01T02:00:00Z', paid_at: null, bank_reference: 'REF-000009' }] as never, next: null });
  await renderScreen();
  expect(await screen.findByText(label)).toBeTruthy();
  expect(screen.queryByText(/REF-000009/)).toBeNull();
  // A cancelled payout's money is back in the amount (review-7m4b m-4).
  expect(screen.getByText(/Payouts being prepared, sent or paid are already taken off this amount\. A cancelled payout is added back\./)).toBeTruthy();
});

it('marks the amount that stays after a failed refresh as possibly out of date', async () => {
  jest.mocked(fetchEarnings).mockResolvedValueOnce(summary).mockRejectedValue(new TypeError('x'));
  jest.mocked(fetchPayouts).mockResolvedValue({ items: [], next: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><Earnings /></View></QueryClientProvider>);
  await screen.findByText('₱0.00');
  expect(screen.queryByText('This may be out of date.')).toBeNull();
  await act(async () => { await client.refetchQueries(); });
  expect(await screen.findByText('This may be out of date.')).toBeTruthy();
});
