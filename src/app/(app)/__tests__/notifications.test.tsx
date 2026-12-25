/** The inbox screen (6M-6). Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { fetchVisit } from '@/features/appointments/api';
import { fetchMe } from '@/features/auth/api';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { ApiError } from '@mediconnect/api-client';
import { fetchNotifications, markAllRead, markRead, notificationKeys, type Notification } from '@/features/notifications/api';
import { session } from '@/lib/api';
import Notifications from '../notifications';
import { anAccount, anAppointment } from '../../../../testing/contract';

const mockBlur: { current: (() => void) | void } = { current: undefined };
jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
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
jest.mock('@/features/doctors/api', () => {
  const { aDoctorProfile } = jest.requireActual<typeof import('../../../../testing/contract')>('../../../../testing/contract');
  return { fetchMyDoctorProfile: jest.fn(async () => aDoctorProfile()) };
});
jest.mock('@/features/notifications/api', () => ({
  ...jest.requireActual('@/features/notifications/api'),
  fetchNotifications: jest.fn(),
  markRead: jest.fn(),
  markAllRead: jest.fn(),
}));

const note = (id: string, extra: Partial<Notification> = {}): Notification => ({ id, type: 'appointments.cancelled', title: `Title ${id}`, body: 'Open the app for details.', data: { appointment_id: 'ap1' }, read_at: null, created_at: '2026-12-22T02:00:00Z', ...extra });
const tap = async (name: string | RegExp) => act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
let clientInUse: QueryClient;
const renderScreen = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: Infinity } } });
  clientInUse = client;
  await render(<QueryClientProvider client={client}><View><Notifications /></View></QueryClientProvider>);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchMe).mockResolvedValue(anAccount({ roles: ['PATIENT'] }));
  jest.mocked(markRead).mockImplementation(async (id) => note(id, { read_at: '2026-12-22T04:00:00Z' }));
  jest.mocked(markAllRead).mockResolvedValue(0);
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

describe('mark as read is shown at once (debt row 17)', () => {
  /** A server that keeps what it was told, so a re-read shows the truth. */
  const inbox = () => {
    const rows = [note('a'), note('b')];
    const read = (id: string) => {
      const row = rows.find((r) => r.id === id)!;
      row.read_at = '2026-12-22T04:00:00Z';
      return { ...row };
    };
    jest.mocked(fetchNotifications).mockImplementation(async () => ({ items: rows.map((r) => ({ ...r })), next: null, unread: rows.filter((r) => !r.read_at).length }));
    return { rows, read };
  };
  /** An answer the test gives when it wants to. */
  const held = <T,>() => {
    let yes!: (v: T) => void;
    let no!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => { yes = a; no = b; });
    return { promise, yes: (v: T) => act(async () => yes(v)), no: (e: unknown) => act(async () => no(e)) };
  };
  const markButton = (title: string) => screen.queryByRole('button', { name: new RegExp(`^Mark as read: ${title}`) });
  const open = async () => {
    await renderScreen();
    await screen.findByText('2 unread');
  };
  const gone = () => new ApiError(404, { success: false, code: 'NOT_FOUND', message: 'That notification is gone.', errors: {} });

  it('success: unread at once with the button busy, then the server answer stays', async () => {
    const server = inbox();
    const answer = held<Notification>();
    jest.mocked(markRead).mockReturnValue(answer.promise);
    await open();
    await tap(/^Mark as read: Title a/);
    expect(screen.getByText('1 unread')).toBeTruthy();
    expect(screen.getAllByText('New')).toHaveLength(1);
    expect(markButton('Title a')!.props.accessibilityState).toMatchObject({ busy: true });
    await answer.yes(server.read('a'));
    expect(markButton('Title a')).toBeNull();
    expect(screen.getByText('1 unread')).toBeTruthy();
  });

  it('refusal: the item and the count come back, the reason is said, and it can be pressed again', async () => {
    inbox();
    jest.mocked(markRead).mockRejectedValueOnce(gone());
    await open();
    await tap(/^Mark as read: Title a/);
    expect(await screen.findByText('Not marked as read. That notification is gone.')).toBeTruthy();
    expect(screen.getByText('2 unread')).toBeTruthy();
    expect(screen.getAllByText('New')).toHaveLength(2);
    await tap(/^Mark as read: Title a/);
    expect(markRead).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Not marked as read/)).toBeNull();
  });

  it('no answer: unknown, so it is shown as before and the list is read again', async () => {
    const server = inbox();
    jest.mocked(markRead).mockImplementationOnce(async (id) => {
      server.read(id); // the server did it; the answer is lost
      throw new TypeError('Network request failed');
    });
    await open();
    await tap(/^Mark as read: Title a/);
    expect(await screen.findByText(/could not confirm that it was marked as read/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1 unread')).toBeTruthy());
    expect(markButton('Title a')).toBeNull();
  });

  it('two presses on one item send once', async () => {
    inbox();
    jest.mocked(markRead).mockReturnValue(new Promise(() => {}));
    await open();
    const button = markButton('Title a')!;
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    await tap(/^Mark as read: Title a/);
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it('two items: each stays busy on its own, and a failure of the first is still said', async () => {
    const server = inbox();
    const a = held<Notification>();
    const b = held<Notification>();
    jest.mocked(markRead).mockImplementation((id) => (id === 'a' ? a.promise : b.promise));
    await open();
    await tap(/^Mark as read: Title a/);
    await tap(/^Mark as read: Title b/);
    expect(markButton('Title a')!.props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.queryByText('2 unread')).toBeNull();
    await a.no(gone());
    expect(screen.getByText('Not marked as read. That notification is gone.')).toBeTruthy();
    expect(screen.getByText('1 unread')).toBeTruthy();
    expect(markButton('Title b')!.props.accessibilityState).toMatchObject({ busy: true });
    await b.yes(server.read('b'));
    await waitFor(() => expect(markButton('Title b')).toBeNull());
    expect(screen.getByText('1 unread')).toBeTruthy();
    expect(screen.getByText('Not marked as read. That notification is gone.')).toBeTruthy();
  });

  it('a read already on its way cannot put "New" back', async () => {
    inbox();
    jest.mocked(markRead).mockReturnValue(new Promise(() => {}));
    await open();
    const late = held<Awaited<ReturnType<typeof fetchNotifications>>>();
    jest.mocked(fetchNotifications).mockReturnValueOnce(late.promise);
    await act(async () => { void clientInUse.refetchQueries({ queryKey: ['notifications'] }); });
    await tap(/^Mark as read: Title a/);
    await late.yes({ items: [note('a'), note('b')], next: null, unread: 2 });
    expect(screen.getByText('1 unread')).toBeTruthy();
  });

  it('mark all: read at once, the button busy; a refusal brings back exactly what was new', async () => {
    inbox();
    const answer = held<number | null>();
    jest.mocked(markAllRead).mockReturnValue(answer.promise);
    await open();
    await tap('Mark all as read');
    expect(screen.queryAllByText('New')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Mark all as read' }).props.accessibilityState).toMatchObject({ busy: true });
    await answer.no(gone());
    expect(screen.getByText('2 unread')).toBeTruthy();
    expect(screen.getAllByText('New')).toHaveLength(2);
    expect(screen.getByText('Not marked as read. That notification is gone.')).toBeTruthy();
  });

  it('mark all with the unread ones not loaded: a lost answer brings the count back, even if the list cannot be read', async () => {
    jest.mocked(fetchNotifications).mockResolvedValueOnce({ items: [note('a', { read_at: '2026-12-22T03:00:00Z' })], next: 'c2', unread: 3 }).mockRejectedValue(new TypeError('offline'));
    jest.mocked(markAllRead).mockRejectedValue(new TypeError('offline'));
    await renderScreen();
    await screen.findByText('3 unread');
    await tap('Mark all as read');
    expect(screen.getByText('3 unread')).toBeTruthy();
  });
});

describe('an answer to a mark sent by one person changes nothing in the next person\'s list (check-clients26 F-1)', () => {
  const signIn = (who: string) => act(async () => { await session.signIn({ access_token: who, refresh_token: null, device_id: 'd' }); });

  it.each([
    ['one', 'success'], ['one', 'refusal'], ['one', 'a lost answer'],
    ['all', 'success'], ['all', 'refusal'], ['all', 'a lost answer'],
  ])('mark %s: %s', async (mark, outcome) => {
    let yes!: (v: unknown) => void;
    let no!: (e: unknown) => void;
    const answer = new Promise((a, b) => { yes = a; no = b; });
    // Ben's own mark stays on its way.
    jest.mocked(markRead).mockImplementation((id) => (id === 'z' ? new Promise(() => {}) : (answer as Promise<Notification>)));
    jest.mocked(markAllRead).mockReturnValue(answer as Promise<number | null>);
    // Ana. For "mark all", the unread ones are on later pages: nothing loaded says whose count it was.
    jest.mocked(fetchNotifications).mockResolvedValueOnce(
      mark === 'one' ? { items: [note('a')], next: null, unread: 1 } : { items: [note('p', { read_at: '2026-12-22T03:00:00Z' })], next: 'c2', unread: 3 },
    );
    await signIn('ana');
    await renderScreen();
    await screen.findByText(mark === 'one' ? 'Title a' : 'Title p');
    await tap(mark === 'one' ? /^Mark as read: Title a/ : 'Mark all as read');
    const client = clientInUse;

    // Ana signs out (the app drops every cached answer, and her screens), and Ben signs in.
    await cleanup();
    await act(async () => { await session.signOut('user'); });
    client.clear();
    await signIn('ben');
    jest.mocked(fetchNotifications).mockResolvedValue({ items: [note('z')], next: null, unread: 1 });
    await render(<QueryClientProvider client={client}><View><Notifications /></View></QueryClientProvider>);
    await screen.findByText('1 unread');
    await tap(/^Mark as read: Title z/);
    const bens = client.getQueryData(notificationKeys.list);
    const reads = jest.mocked(fetchNotifications).mock.calls.length;

    await act(async () => {
      if (outcome === 'success') yes(mark === 'one' ? note('a', { read_at: '2026-12-22T04:00:00Z' }) : 5);
      else no(outcome === 'refusal' ? new ApiError(404, { success: false, code: 'NOT_FOUND', message: 'Gone.', errors: {} }) : new TypeError('Network request failed'));
    });

    expect(client.getQueryData(notificationKeys.list)).toBe(bens);
    // Nor is Ben's list read again under his own mark, which would put "New" back.
    expect(fetchNotifications).toHaveBeenCalledTimes(reads);
    expect(screen.queryByText(/marked as read/)).toBeNull();
  });
});
