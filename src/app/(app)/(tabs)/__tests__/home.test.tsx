/** Home: an unread count that cannot be read is not the same as none (review-6m6 n-4). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { fetchNotifications } from '@/features/notifications/api';
import Home from '../index';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/auth/api', () => ({ fetchMe: jest.fn(async () => ({ roles: ['PATIENT'] })) }));
jest.mock('@/features/walkins/patientHooks', () => ({ useMyEntries: () => ({ data: [] }) }));
jest.mock('@/features/notifications/api', () => ({ ...jest.requireActual('@/features/notifications/api'), fetchNotifications: jest.fn() }));

afterEach(async () => { await cleanup(); });

const renderHome = async () =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}><View><Home /></View></QueryClientProvider>);

it.each([
  ['fails', () => Promise.reject(new TypeError('x')), 'Notifications, unread count not available'],
  ['has no count', () => Promise.resolve({ items: [], next: null, unread: null }), 'Notifications, unread count not available'],
  ['says none', () => Promise.resolve({ items: [], next: null, unread: 0 }), 'Notifications'],
])('when the count %s the button says so', async (_name, answer, label) => {
  jest.mocked(fetchNotifications).mockImplementation(answer);
  await renderHome();
  expect(await screen.findByRole('button', { name: label })).toBeTruthy();
});
