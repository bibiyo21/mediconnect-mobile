/** My visits: what a card says as time passes. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/appointments/api';
import Visits from '../index';
import { anAppointment } from '../../../../../testing/contract';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), dismissTo: jest.fn() },
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/appointments/api', () => ({ ...jest.requireActual('@/features/appointments/api'), fetchVisits: jest.fn() }));

const fetchVisits = jest.mocked(api.fetchVisits);
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

let client: QueryClient;
async function renderScreen() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><Visits /></View></QueryClientProvider>);
  await settle();
}
afterEach(async () => {
  await cleanup();
  client.clear();
});

const waiting = (ms: number) => anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: new Date(Date.now() + ms).toISOString() });

it('a card left open past the deadline stops saying the clinic has time', async () => {
  fetchVisits.mockResolvedValue({ items: [waiting(300)], next: null });
  await renderScreen();
  expect(screen.getByText(/The clinic has until/)).toBeTruthy();
  await settle(500);
  expect(screen.queryByText(/The clinic has until/)).toBeNull();
  expect(screen.getByText(/The clinic had until/)).toBeTruthy();
});

it('judges the deadline by the server’s clock', async () => {
  fetchVisits.mockResolvedValue({ items: [waiting(60_000)], next: null, skew: 3_600_000 });
  await renderScreen();
  expect(screen.getByText(/The clinic had until/)).toBeTruthy();
});
