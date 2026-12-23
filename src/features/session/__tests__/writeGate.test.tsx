/**
 * Web session rule 6 (review-6m8 M-1, m-1): no write while who is signed in is in doubt. The real API client,
 * SessionManager and SessionProvider over a fake server. Synthetic data only.
 */
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { requestAccountDeletion, signOutDevice } from '@/features/auth/api';
import { session } from '@/lib/api';
import { SessionProvider } from '../SessionProvider';

interface Sent {
  call: string;
  answer: (status: number, body?: unknown) => void;
}
const mockSent: Sent[] = [];
const mockTold = jest.fn();
let mockNews: (news: 'changed' | 'signedOut') => void = () => {};
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('@/lib/tabs', () => ({
  canTellTabs: true,
  tellOtherTabs: (news = 'signedOut') => mockTold(news),
  onTabNews: (listener: typeof mockNews) => {
    mockNews = listener;
    return () => {};
  },
}));
// Both read a real browser's address when loaded as the web build.
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('@/components/ui/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
// The session picks cookie mode when it is created, so the platform is set before it loads.
jest.mock('@/lib/api', () => {
  jest.requireActual('react-native').Platform.OS = 'web';
  return jest.requireActual('@/lib/api');
});

const listeners: Record<string, () => void> = {};
const reload = jest.fn();
const realFetch = globalThis.fetch;
const added = window.addEventListener;
const removed = window.removeEventListener;
const location = window.location;

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const waiting = (call: string) => mockSent.filter((s) => s.call === call);
const answer = async (sent: Sent, status: number, body?: unknown) => {
  sent.answer(status, body);
  await settle();
};
const me = (id: string) => ({ data: { id } });
const WRITE = 'DELETE /auth/devices/d1';
const CHECK = 'GET /auth/me';
const COOKIE = 'GET /sanctum/csrf-cookie';
/** A save pressed now. `outcome` resolves to 'sent' or the code it was stopped with. */
const hold = async () => {
  const outcome = signOutDevice('d1').then(
    () => 'sent',
    (error: { code?: string }) => error.code,
  );
  await settle();
  return { outcome };
};
const newsOfChange = async () => {
  await act(async () => mockNews('changed'));
  await settle();
};
const cookie = () => answer(waiting(COOKIE).at(-1)!, 204);

beforeEach(async () => {
  Object.assign(globalThis, {
    document: { visibilityState: 'visible', cookie: '', addEventListener: (name: string, fn: () => void) => (listeners[name] = fn), removeEventListener: () => {} },
  });
  window.addEventListener = ((name: string, fn: () => void) => (listeners[name] = fn)) as never;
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
  mockSent.length = 0;
  await act(async () => { await session.signOut('user'); });
  await render(<SessionProvider><Text>page</Text></SessionProvider>);
  await settle();
  await answer(waiting(CHECK)[0], 200, me('ana'));
  mockSent.length = 0;
  mockTold.mockClear();
  reload.mockClear();
});
afterEach(async () => {
  await cleanup();
  globalThis.fetch = realFetch;
  window.addEventListener = added;
  window.removeEventListener = removed;
  Object.defineProperty(window, 'location', { configurable: true, value: location });
  delete (globalThis as { document?: unknown }).document;
});

it('M-1: "changed" arrives while the CSRF cookie is on its way: nothing is sent', async () => {
  const { outcome } = await hold();
  await newsOfChange();
  await cookie();
  expect(waiting(WRITE)).toHaveLength(0);
  await answer(waiting(CHECK)[0], 200, me('ben'));
  await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
  expect(waiting(WRITE)).toHaveLength(0);
  expect(reload).toHaveBeenCalled();
});

it('M-1: a tab shown again whose check answers 503 is covered, and a save is not sent', async () => {
  await act(async () => listeners.visibilitychange());
  await settle();
  await answer(waiting(CHECK)[0], 503);
  expect(screen.getByText(/We could not check your sign-in/)).toBeTruthy();
  const { outcome } = await hold();
  await cookie();
  await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
  expect(waiting(WRITE)).toHaveLength(0);
});

it('a save waits for the running check and is sent when the account is the same', async () => {
  await newsOfChange();
  await hold();
  await cookie();
  expect(waiting(WRITE)).toHaveLength(0);
  await answer(waiting(CHECK)[0], 200, me('ana'));
  expect(waiting(WRITE)).toHaveLength(1);
});

it('an answer sent before a second "changed" does not confirm the account', async () => {
  await newsOfChange();
  await hold();
  await cookie();
  await newsOfChange();
  await answer(waiting(CHECK)[0], 200, me('ana'));
  expect(waiting(WRITE)).toHaveLength(0);
  await answer(waiting(CHECK)[1], 200, me('ana'));
  expect(waiting(WRITE)).toHaveLength(1);
});

it('a window that is only focused asks again, so a save after it waits', async () => {
  await act(async () => listeners.focus());
  await settle();
  const { outcome } = await hold();
  await cookie();
  expect(waiting(WRITE)).toHaveLength(0);
  await answer(waiting(CHECK)[0], 200, me('ben'));
  await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
});

it('m-1: a late answer to a deletion request never tells the other tabs "signed out"', async () => {
  const asked = requestAccountDeletion('synthetic-password');
  await settle();
  await cookie();
  await act(async () => { await session.signOut('user'); mockNews('signedOut'); mockNews('changed'); });
  mockTold.mockClear();
  await answer(waiting('POST /auth/account/deletion-request')[0], 200, { data: { deletion_scheduled_for: '2027-01-22' } });
  await asked;
  expect(mockTold.mock.calls).toEqual([['changed']]);
});
