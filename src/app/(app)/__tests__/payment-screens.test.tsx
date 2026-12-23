/** review-6m8 m-2, m-4 and n-3: the visit notice, the earnings lines and the return screen. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import type { ReactElement } from 'react';
import { Platform, View } from 'react-native';
import { fetchVisit } from '@/features/appointments/api';
import { fetchEarnings, fetchPayouts } from '@/features/earnings/api';
import { fetchLatestPayment, fetchPayment } from '@/features/payments/api';
import Visit from '../appointments/[id]';
import DoctorEarnings from '../doctor/earnings';
import PaymentReturn from '../payments/return';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => ({ id: 'ap1' }),
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(), dismissBrowser: jest.fn(async () => undefined) }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
let mockOffline = false;
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline }));
jest.mock('@/features/appointments/CheckInCard', () => ({ CheckInCard: () => null }));
jest.mock('@/features/appointments/MovePanel', () => ({ MovePanel: () => null }));
jest.mock('@/features/appointments/CancelPanel', () => ({ CancelPanel: () => null }));
jest.mock('@/features/appointments/ProposalPanel', () => ({ ProposalPanel: () => null }));
jest.mock('@/features/appointments/api', () => ({ fetchVisit: jest.fn(), visitKeys: { one: (id: string) => ['visit', id] } }));
jest.mock('@/features/payments/api', () => ({ fetchPayment: jest.fn(), fetchLatestPayment: jest.fn(), startPayment: jest.fn(), cancelPayment: jest.fn() }));
jest.mock('@/features/earnings/api', () => ({ ...jest.requireActual('@/features/earnings/api'), fetchEarnings: jest.fn(), fetchPayouts: jest.fn() }));

let client: QueryClient;
const show = async (screenUnderTest: ReactElement) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View>{screenUnderTest}</View></QueryClientProvider>);
  await act(() => new Promise((done) => setTimeout(done, 10)));
};
afterEach(async () => {
  await cleanup();
  client?.clear();
});

const visit = (actions: string[]) => ({
  id: 'ap1', reference_code: 'SYN-1', status: 'PENDING_PAYMENT', payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null,
  allowed_actions: actions, starts_at: '2027-01-05T02:00:00Z', doctor: { id: 'd1', display_name: 'Dr. Synthetic' }, location: null, service: { name: 'Consultation' },
  patient: { first_name: 'Test', last_name: 'Person' }, needs_rescheduling: false, reschedule_proposal: null, coverage: null,
});
jest.mock('@/features/appointments/copy', () => ({ ...jest.requireActual('@/features/appointments/copy'), placeName: () => 'Online', payerName: () => 'Self-pay' }));

it('m-2: under review, nothing on the visit says to pay', async () => {
  jest.mocked(fetchVisit).mockResolvedValue(visit(['cancel']) as never);
  jest.mocked(fetchPayment).mockResolvedValue({ id: 'p1', under_review: true, status: 'FAILED', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, appointment_status: 'PENDING_PAYMENT', next_action: null, refund: null, expires_at: null } as never);
  await show(<Visit />);
  expect(await screen.findByText(/Please do not pay again/)).toBeTruthy();
  expect(screen.queryByText(/Pay below/)).toBeNull();
  expect(screen.queryByText(/until it is paid/)).toBeNull();
});

it('m-2: without the pay action the notice does not say "Pay below"', async () => {
  jest.mocked(fetchVisit).mockResolvedValue(visit(['cancel']) as never);
  jest.mocked(fetchPayment).mockResolvedValue(null);
  await show(<Visit />);
  expect(await screen.findByText(/until it is paid. Contact the clinic./)).toBeTruthy();
});

const money = (held: number) => ({ amount: held, currency: 'PHP' });
it.each([[0, 0], [5000, 2]])('m-4: the held amounts of %d centavos show %d lines', async (held, lines) => {
  jest.mocked(fetchEarnings).mockResolvedValue({ withdrawable: { ...money(100000), completed: 100000, kept: 0 }, minimum_amount: money(50000), hold_days_after_completion: 3, on_hold: money(held), open_refunds: money(held), account: null } as never);
  jest.mocked(fetchPayouts).mockResolvedValue({ items: [], next: undefined } as never);
  await show(<DoctorEarnings />);
  expect(screen.queryAllByText(/^(Not ready yet|Held for open refunds)/)).toHaveLength(lines);
});

it('m-4, n-3: the return screen closes the iOS browser and goes back to the page behind it', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  jest.mocked(fetchLatestPayment).mockResolvedValue(null);
  await show(<PaymentReturn />);
  expect(WebBrowser.dismissBrowser).toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Go back' })); });
  expect(router.back).toHaveBeenCalled();
  platform.restore();
});

const latest = (extra: object = {}) => ({ id: 'p1', payable_id: 'ap1', under_review: false, status: 'PENDING', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, appointment_status: 'PENDING_PAYMENT', next_action: null, refund: null, ...extra });

describe('the return screen asks for the latest payment', () => {
  beforeEach(() => {
    mockOffline = false;
    jest.mocked(fetchVisit).mockReset().mockResolvedValue(visit([]) as never);
    jest.mocked(fetchLatestPayment).mockReset();
  });

  it('shows it with the visit, and never says paid before the server does', async () => {
    jest.mocked(fetchLatestPayment).mockResolvedValue(latest() as never);
    await show(<PaymentReturn />);
    expect(await screen.findByText(/payment of .*650.00 is not confirmed yet. If you have paid, do not pay again./)).toBeTruthy();
    expect(await screen.findByText(/Dr. Synthetic/)).toBeTruthy();
    expect(screen.queryByText(/We received/)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Open this visit' })); });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/appointments/[id]', params: { id: 'ap1' } });
  });

  it('says that no payment was found', async () => {
    jest.mocked(fetchLatestPayment).mockResolvedValue(null);
    await show(<PaymentReturn />);
    expect(await screen.findByText(/We found no payment./)).toBeTruthy();
    expect(fetchVisit).not.toHaveBeenCalled();
  });

  it('a failed read is not "no payment"', async () => {
    jest.mocked(fetchLatestPayment).mockRejectedValue(new Error('down'));
    await show(<PaymentReturn />);
    expect(await screen.findByText(/Do not pay again until you can see your payment./)).toBeTruthy();
    expect(screen.queryByText(/We found no payment/)).toBeNull();
  });

  it('keeps the payment when the visit cannot be read, and says when offline', async () => {
    mockOffline = true;
    jest.mocked(fetchLatestPayment).mockResolvedValue(latest() as never);
    jest.mocked(fetchVisit).mockRejectedValue(new Error('down'));
    await show(<PaymentReturn />);
    expect(await screen.findByText('We could not load the visit details just now.')).toBeTruthy();
    expect(screen.getByText('You are offline. This may be out of date.')).toBeTruthy();
  });

  it('a cancelled payment whose money came late is being returned, and the visit is not confirmed', async () => {
    jest.mocked(fetchLatestPayment).mockResolvedValue(latest({ status: 'PAID', refund: { status: 'PROCESSING', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 65000, currency: 'PHP' } } }) as never);
    await show(<PaymentReturn />);
    expect(await screen.findByText(/This payment had been cancelled. It is being returned in full. Your visit is not confirmed./)).toBeTruthy();
  });
});
