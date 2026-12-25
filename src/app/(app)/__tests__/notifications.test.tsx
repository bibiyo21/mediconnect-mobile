/** The inbox screen (6M-6). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { fetchVisit } from '@/features/appointments/api';
import { fetchMe } from '@/features/auth/api';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { fetchNotifications, markAllRead, markRead } from '@/features/notifications/api';
import Notifications from '../notifications';
import { anAccount, anAppointment } from '../../../../testing/contract';

const mockBlur: { current: (() => void) | void } = { current: undefined };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), dismissTo: jest.fn() },
  useFocusEffect: (effect: () => () => void) => {
    const { useEffect: run } = jest.requireActual('react');
    run(() => {
      mockBlur.current = effect();
    }, [effect]);
  },
}));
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
  jest.mocked(fetchMe).mockResolvedValue(anAccount({ roles: ['PATIENT'] }));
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
  // Up to the newest notice on screen, so one that arrives meanwhile stays unread.
  expect(jest.mocked(markAllRead).mock.calls[0][0]).toBe('a');
  await tap(/^Open: Title a/);
  expect(router.push).toHaveBeenCalledWith('/appointments/ap1');
  expect(fetchVisit).not.toHaveBeenCalled();
});

it.each([['d1', '/doctor/appointments'], ['d2', '/appointments/ap1']])('a doctor account: the visit of doctor %s opens %s', async (doctor, route) => {
  jest.mocked(fetchMe).mockResolvedValue(anAccount({ roles: ['PATIENT', 'DOCTOR'] }));
  jest.mocked(fetchVisit).mockResolvedValue(anAppointment({ doctor: { id: doctor, display_name: 'Dr. Test' } }));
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

const account = async (roles = ['PATIENT', 'DOCTOR']) => {
  jest.mocked(fetchMe).mockResolvedValue(anAccount({ roles }));
  jest.mocked(fetchNotifications).mockResolvedValue({ items: [note('a')], next: null, unread: 25 });
  await renderScreen();
  await screen.findByText('Title a');
  await waitFor(() => expect(screen.getByRole('button', { name: /^Open: Title a/ }).props.accessibilityState.disabled).toBeFalsy());
};

it('shows the unread total of the server, not the number of items loaded', async () => {
  await account(['PATIENT']);
  expect(screen.getByText('25 unread')).toBeTruthy();
});

it('a doctor whose profile cannot be read stays here, unread, and can press again', async () => {
  jest.mocked(fetchVisit).mockResolvedValue(anAppointment({ doctor: { id: 'd1', display_name: 'Dr. Test' } }));
  jest.mocked(fetchMyDoctorProfile).mockRejectedValueOnce(new TypeError('x'));
  await account();
  await tap(/^Open: Title a/);
  expect(screen.getByText(/could not check where this leads/)).toBeTruthy();
  expect(router.push).not.toHaveBeenCalled();
  expect(markRead).not.toHaveBeenCalled();
  await tap(/^Open: Title a/);
  expect(router.push).toHaveBeenCalledWith('/doctor/appointments');
});

it('a second press is ignored, and leaving before the answer goes nowhere', async () => {
  let answer!: (v: ReturnType<typeof anAppointment>) => void;
  jest.mocked(fetchVisit).mockReturnValue(new Promise((r) => (answer = r)));
  await account();
  await tap(/^Open: Title a/);
  await tap(/^Open: Title a/);
  expect(fetchVisit).toHaveBeenCalledTimes(1);
  await act(async () => {
    mockBlur.current?.();
    answer(anAppointment({ doctor: { id: 'd1', display_name: 'Dr. Test' } }));
  });
  expect(router.push).not.toHaveBeenCalled();
});

it('"Open" on a visit waits until the account is known', async () => {
  jest.mocked(fetchMe).mockReturnValue(new Promise(() => {}));
  jest.mocked(fetchNotifications).mockResolvedValue({ items: [note('a')], next: null, unread: 1 });
  await renderScreen();
  await screen.findByText('Title a');
  expect(screen.getByRole('button', { name: /^Open: Title a/ }).props.accessibilityState.disabled).toBe(true);
});

it('a failed "mark as read" says so and the item stays new, until "mark all" works', async () => {
  jest.mocked(markRead).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await account(['PATIENT']);
  await tap(/^Mark as read: Title a/);
  expect(await screen.findByText(/could not reach MediConnect/)).toBeTruthy();
  expect(screen.getByText('New')).toBeTruthy();
  await tap('Mark all as read');
  await waitFor(() => expect(screen.queryByText(/could not reach MediConnect/)).toBeNull());
});
