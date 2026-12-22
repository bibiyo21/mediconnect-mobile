/** The inbox screen (6M-6). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { fetchVisit } from '@/features/appointments/api';
import { fetchMe } from '@/features/auth/api';
import { fetchNotifications, markAllRead, markRead } from '@/features/notifications/api';
import Notifications from '../notifications';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), dismissTo: jest.fn() } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ refetchInterval: false }) }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/features/auth/api', () => ({ fetchMe: jest.fn() }));
jest.mock('@/features/appointments/api', () => ({ fetchVisit: jest.fn() }));
jest.mock('@/features/doctors/api', () => ({ fetchMyDoctorProfile: jest.fn(async () => ({ id: 'd1' })) }));
jest.mock('@/features/notifications/api', () => ({
  ...jest.requireActual('@/features/notifications/api'),
  fetchNotifications: jest.fn(),
  markRead: jest.fn(async () => undefined),
  markAllRead: jest.fn(async () => undefined),
}));

const note = (id: string, extra: object = {}) => ({ id, type: 'appointments.cancelled', title: `Title ${id}`, body: 'Open the app for details.', data: { appointment_id: 'ap1' }, read_at: null, created_at: '2026-12-22T02:00:00Z', ...extra });
const tap = async (name: string | RegExp) => act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
const renderScreen = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><Notifications /></View></QueryClientProvider>);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchMe).mockResolvedValue({ roles: ['PATIENT'] } as never);
});
afterEach(async () => { await cleanup(); });

it('shows the empty state', async () => {
  jest.mocked(fetchNotifications).mockResolvedValue({ items: [], next: null, unread: 0 });
  await renderScreen();
  expect(await screen.findByText('You have no notifications.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
});

it('pages, marks one and all read, and opens the visit', async () => {
  jest.mocked(fetchNotifications).mockImplementation(async (cursor) =>
    cursor ? { items: [note('b', { read_at: '2026-12-22T03:00:00Z', data: {}, type: 'rbac.x' })], next: null, unread: 1 } : { items: [note('a')], next: 'c2', unread: 1 },
  );
  await renderScreen();
  expect(await screen.findByText('1 unread')).toBeTruthy();
  await tap('Show more');
  expect(await screen.findByText('Title b')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Open: Title b/ })).toBeNull();
  await tap(/^Mark as read: Title a/);
  expect(jest.mocked(markRead).mock.calls[0][0]).toBe('a');
  await tap('Mark all as read');
  expect(markAllRead).toHaveBeenCalledTimes(1);
  await tap(/^Open: Title a/);
  expect(router.push).toHaveBeenCalledWith('/appointments/ap1');
  expect(fetchVisit).not.toHaveBeenCalled();
});

it.each([['d1', '/doctor/appointments'], ['d2', '/appointments/ap1']])('a doctor account: the visit of doctor %s opens %s', async (doctor, route) => {
  jest.mocked(fetchMe).mockResolvedValue({ roles: ['PATIENT', 'DOCTOR'] } as never);
  jest.mocked(fetchVisit).mockResolvedValue({ doctor: { id: doctor } } as never);
  jest.mocked(fetchNotifications).mockResolvedValue({ items: [note('a')], next: null, unread: 1 });
  await renderScreen();
  await waitFor(() => expect(fetchMe).toHaveBeenCalled());
  await screen.findByText('Title a');
  await tap(/^Open: Title a/);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith(route));
});

it('a failed load can be retried', async () => {
  jest.mocked(fetchNotifications).mockRejectedValueOnce(new TypeError('x')).mockResolvedValueOnce({ items: [note('a')], next: null, unread: 1 });
  await renderScreen();
  await screen.findByRole('button', { name: 'Try again' });
  await tap('Try again');
  expect(await screen.findByText('Title a')).toBeTruthy();
});
