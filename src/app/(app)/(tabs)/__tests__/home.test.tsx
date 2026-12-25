/** Home: an unread count that cannot be read is not the same as none (review-6m6 n-4). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { fetchUnreadCount } from '@/features/notifications/api';
import Home from '../index';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/auth/api', () => {
  const { anAccount } = jest.requireActual<typeof import('../../../../../testing/contract')>('../../../../../testing/contract');
  return { fetchMe: jest.fn(async () => anAccount({ roles: ['PATIENT'] })) };
});
jest.mock('@/features/walkins/patientHooks', () => ({ useMyEntries: () => ({ data: [] }) }));
jest.mock('@/features/notifications/api', () => ({ ...jest.requireActual('@/features/notifications/api'), fetchUnreadCount: jest.fn() }));

afterEach(async () => { await cleanup(); });

const renderHome = async () =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}><View><Home /></View></QueryClientProvider>);

it.each([
  ['fails', () => Promise.reject(new TypeError('x')), 'Notifications, unread count not available'],
  ['is missing', () => Promise.resolve(null), 'Notifications, unread count not available'],
  ['says none', () => Promise.resolve(0), 'Notifications'],
  ['says three', () => Promise.resolve(3), 'Notifications, 3 unread'],
])('when the count %s the button says so', async (_name, answer, label) => {
  jest.mocked(fetchUnreadCount).mockImplementation(answer);
  await renderHome();
  expect(await screen.findByRole('button', { name: label })).toBeTruthy();
});
