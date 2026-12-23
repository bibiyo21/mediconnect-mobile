/** review-6m8 m-2, m-4 and n-3: the visit notice, the earnings lines and the return screen. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import type { ReactElement } from 'react';
import { Platform, View } from 'react-native';
import { fetchVisit } from '@/features/appointments/api';
import { fetchEarnings, fetchPayouts } from '@/features/earnings/api';
import { fetchPayment } from '@/features/payments/api';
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
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/CheckInCard', () => ({ CheckInCard: () => null }));
jest.mock('@/features/appointments/MovePanel', () => ({ MovePanel: () => null }));
jest.mock('@/features/appointments/CancelPanel', () => ({ CancelPanel: () => null }));
jest.mock('@/features/appointments/ProposalPanel', () => ({ ProposalPanel: () => null }));
jest.mock('@/features/appointments/api', () => ({ fetchVisit: jest.fn(), visitKeys: { one: (id: string) => ['visit', id] } }));
jest.mock('@/features/payments/api', () => ({ fetchPayment: jest.fn(), startPayment: jest.fn(), cancelPayment: jest.fn() }));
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
  await show(<PaymentReturn />);
  expect(WebBrowser.dismissBrowser).toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Go back' })); });
  expect(router.back).toHaveBeenCalled();
  platform.restore();
});
