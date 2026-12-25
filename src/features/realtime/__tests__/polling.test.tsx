/** Debt row 17 (F6): polling stops with the app in the background or under another screen; one owner re-reads on return. */
import { focusManager, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { visitKeys } from '@/features/appointments/api';
import { useMyEntries } from '@/features/walkins/patientHooks';
import { fetchMyEntries } from '@/features/walkins/patientApi';
import { queryClient } from '@/lib/queryClient';
import { RealtimeProvider } from '../RealtimeProvider';
import { useScreenInterval } from '../useScreenInterval';

const mockScreen: { focus?: () => void; blur?: () => void } = {};
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => () => void) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(() => {
      let stop: (() => void) | undefined = effect();
      mockScreen.focus = () => { stop = effect(); };
      mockScreen.blur = () => stop?.();
    }, [effect]);
  },
}));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('@/features/auth/api', () => {
  const { anAccount } = jest.requireActual<typeof import('../../../../testing/contract')>('../../../../testing/contract');
  return { fetchMe: jest.fn(async () => anAccount()) };
});
jest.mock('@/features/doctors/api', () => ({ fetchMyDoctorProfile: jest.fn() }));
jest.mock('@/features/walkins/patientApi', () => ({ ...jest.requireActual('@/features/walkins/patientApi'), fetchMyEntries: jest.fn(async () => []) }));
jest.mock('@/lib/realtime', () => ({ createAppRealtime: () => null }));

const listeners: ((state: AppStateStatus) => void)[] = [];
const appState = (state: AppStateStatus) => act(async () => { for (const listen of [...listeners]) listen(state); });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeAll(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => void listeners.splice(listeners.indexOf(listener as never), 1) } as ReturnType<typeof AppState.addEventListener>;
  });
  // `queryClient` was imported before the spy: subscribe the library again, through it.
  jest.requireActual<typeof import('@/lib/appFocus')>('@/lib/appFocus').followAppState();
});
beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
  await cleanup();
  queryClient.clear();
  focusManager.setFocused(undefined);
  jest.useRealTimers();
});

it('a screen keeps its interval only while it is the one shown', async () => {
  const { result } = await renderHook(() => useScreenInterval(30_000));
  expect(result.current).toBe(30_000);
  await act(async () => mockScreen.blur!());
  expect(result.current).toBe(false);
  await act(async () => mockScreen.focus!());
  expect(result.current).toBe(30_000);
});

function Screen({ read, other }: { read: () => Promise<number>; other: () => Promise<number> }) {
  // Stale at once, so anything that re-reads on return would.
  useQuery({ queryKey: [...visitKeys.all, 'test'], queryFn: read, staleTime: 0, refetchInterval: 30_000 });
  // Not one of RealtimeProvider's: the library must not re-read it on return either.
  useQuery({ queryKey: ['not-listed'], queryFn: other, staleTime: 0 });
  return null;
}

it('no polling in the background, and one re-read on return', async () => {
  const read = jest.fn(async () => 1);
  const other = jest.fn(async () => 1);
  await render(<QueryClientProvider client={queryClient}><RealtimeProvider><Screen read={read} other={other} /></RealtimeProvider></QueryClientProvider>);
  await wait(30_000);
  expect(read).toHaveBeenCalledTimes(2);

  await appState('background');
  await wait(120_000);
  expect(read).toHaveBeenCalledTimes(2);

  await appState('active');
  await wait(0);
  expect(read).toHaveBeenCalledTimes(3);
  await wait(30_000);
  expect(read).toHaveBeenCalledTimes(4);
  expect(other).toHaveBeenCalledTimes(1);
});

it('a polling hook of a screen that is under another one asks nothing', async () => {
  // Outside the provider the socket is not live, so the 30 s poll applies.
  await renderHook(() => useMyEntries(true), { wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider> });
  await wait(30_000);
  expect(fetchMyEntries).toHaveBeenCalledTimes(2);
  await act(async () => mockScreen.blur!());
  await wait(120_000);
  expect(fetchMyEntries).toHaveBeenCalledTimes(2);
  await act(async () => mockScreen.focus!());
  await wait(30_000);
  expect(fetchMyEntries).toHaveBeenCalledTimes(3);
});
