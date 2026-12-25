/**
 * Web build: the error screen and the session it replaces (review-sentry H1). The real API client, SessionManager,
 * SessionProvider and error screen over a fake server. Synthetic data only.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Component, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { signOutDevice } from '@/features/auth/api';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { checkSession, SessionProvider } from '../SessionProvider';

interface Sent {
  call: string;
  answer: (status: number, body?: unknown) => void;
}
const mockSent: Sent[] = [];
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('@/lib/tabs', () => ({ canTellTabs: true, tellOtherTabs: () => {}, onTabNews: () => () => {} }));
jest.mock('expo-router', () => ({ router: {}, SplashScreen: { hideAsync: jest.fn(async () => undefined) } }));
jest.mock('@/lib/errorReporting', () => ({ reportError: jest.fn() }));
jest.mock('@/components/ui/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
// The session picks cookie mode when it is created, so the platform is set before it loads.
jest.mock('@/lib/api', () => {
  jest.requireActual('react-native').Platform.OS = 'web';
  return jest.requireActual('@/lib/api');
});

const reload = jest.fn();
const retried = jest.fn();
const realFetch = globalThis.fetch;
const added = window.addEventListener;
const removed = window.removeEventListener;
const location = window.location;

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? <AppErrorBoundary error={this.state.error} retry={async () => retried()} /> : this.props.children;
  }
}

let breakScreen: () => void;
function Page() {
  const [broken, setBroken] = useState(false);
  // eslint-disable-next-line react-hooks/globals -- the test drives the page from outside
  breakScreen = () => setBroken(true);
  if (broken) throw new Error('the screen broke');
  return <Text>page</Text>;
}

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const waiting = (call: string) => mockSent.filter((s) => s.call === call);
const answer = async (sent: Sent, status: number, body?: unknown) => {
  sent.answer(status, body);
  await settle();
};
const me = (id: string) => ({ data: { id } });
const PROFILE = ['patient-profile'];
const WRITE = 'DELETE /auth/devices/d1';
const CHECK = 'GET /auth/me';
const COOKIE = 'GET /sanctum/csrf-cookie';
const save = async () => {
  const outcome = signOutDevice('d1').then(
    () => 'sent',
    (error: { code?: string }) => error.code,
  );
  await settle();
  return { outcome };
};

beforeEach(async () => {
  Object.assign(globalThis, { document: { visibilityState: 'visible', cookie: '', title: '', addEventListener: () => {}, removeEventListener: () => {} } });
  window.addEventListener = (() => {}) as never;
  window.removeEventListener = (() => {}) as never;
  Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
  globalThis.fetch = ((input: Request | string, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      const request = input instanceof Request ? input : new Request(input, init);
      mockSent.push({
        call: `${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`,
        answer: (status, body) => resolve(new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status, headers: { 'Content-Type': 'application/json' } })),
      });
    })) as typeof fetch;
  queryClient.clear();
  await act(async () => { await session.signOut('user'); });
  mockSent.length = 0;
  await render(<Boundary><SessionProvider><Page /></SessionProvider></Boundary>);
  await settle();
  await answer(waiting(CHECK)[0], 200, me('ana'));
  queryClient.setQueryData(PROFILE, { first_name: 'Ana' });
  mockSent.length = 0;
  reload.mockClear();
  retried.mockClear();
});
afterEach(async () => {
  await cleanup();
  queryClient.clear();
  globalThis.fetch = realFetch;
  window.addEventListener = added;
  window.removeEventListener = removed;
  Object.defineProperty(window, 'location', { configurable: true, value: location });
  delete (globalThis as { document?: unknown }).document;
});

it('a save waiting to leave when the screen breaks is never sent', async () => {
  const { outcome } = await save();
  await act(async () => breakScreen());
  await answer(waiting(COOKIE)[0], 204);
  await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
  expect(waiting(WRITE)).toHaveLength(0);
});

it('"Try again" loads the page afresh instead of drawing it over what is in memory', async () => {
  await act(async () => breakScreen());
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(reload).toHaveBeenCalled();
  expect(retried).not.toHaveBeenCalled();
});

it('the cache is empty once the error screen has taken over', async () => {
  await act(async () => breakScreen());
  expect(queryClient.getQueryData(PROFILE)).toBeUndefined();
});

// Without a crash: any other way to run the start-up check again must be as safe.
it.each([
  ['another account than the one shown drops what was read for the earlier one', 'ben', undefined],
  ['the same account keeps what was read', 'ana', { first_name: 'Ana' }],
])('a check that finds %s', async (_, found, left) => {
  await act(async () => { void checkSession(); });
  await settle();
  await answer(waiting(CHECK)[0], 200, me(found));
  expect(session.account).toBe(found);
  expect(queryClient.getQueryData(PROFILE)).toEqual(left);
});
