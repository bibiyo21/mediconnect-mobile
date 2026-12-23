/**
 * The web session rules (lib/session.ts), with the real SessionManager, API client and SessionProvider over a fake
 * server: a doubtful 401 is checked, never dropped and never trusted (review-7m4b M-1, m-1 to m-3, m-6). Synthetic data only.
 */
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { recheckCookieSession } from '@/features/auth/api';
import { api, session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { SessionProvider } from '../SessionProvider';

interface Sent {
  path: string;
  answer: (status: number, body?: unknown) => void;
  fail: () => void;
}
const mockSent: Sent[] = [];
let mockNews: (news: 'changed' | 'signedOut') => void = () => {};
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('@/lib/tabs', () => ({
  canTellTabs: true,
  tellOtherTabs: () => {},
  onTabNews: (listener: typeof mockNews) => {
    mockNews = listener;
    return () => {};
  },
}));
jest.mock('@/lib/api', () => {
  const { SessionManager } = jest.requireActual('@/lib/session');
  const { createApiClient } = jest.requireActual('@mediconnect/api-client');
  const base = 'http://api.test/api/v1';
  const server = (request: Request) =>
    new Promise<Response>((resolve, reject) => {
      mockSent.push({
        path: new URL(request.url).pathname.replace('/api/v1', ''),
        answer: (status, body = {}) => resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })),
        fail: () => reject(new TypeError('offline')),
      });
    });
  const manager = new SessionManager(base, server, { load: async () => null, save: async () => {}, clear: async () => {} }, 'cookie');
  return { session: manager, api: createApiClient({ baseUrl: base, fetch: manager.fetch }), prepareWrites: async () => {} };
});

// The app has no Node types; the last test reads the sources.
declare const __dirname: string;
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync: (dir: string, o: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[];
  readFileSync: (file: string, encoding: 'utf8') => string;
}>('fs');

const me = { data: { id: 'synthetic-1' } };
const waiting = (path: string) => mockSent.filter((s) => s.path === path);
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const answer = async (sent: Sent, status: number, body?: unknown) => {
  sent.answer(status, body);
  await settle();
};
const send = async (path: string, method = 'GET') => {
  void session.fetch(new Request(`http://api.test/api/v1${path}`, { method })).catch(() => undefined);
  await settle();
  return mockSent[mockSent.length - 1];
};
const status = () => session.getState().status;
const covered = () => screen.queryByText('Checking your sign-in') ?? screen.queryByText(/We could not check your sign-in/);

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} } });
  mockSent.length = 0;
  await render(<SessionProvider><Text>page</Text></SessionProvider>);
  await settle();
  await answer(waiting('/auth/me')[0], 200, me);
  mockSent.length = 0;
});
afterEach(async () => {
  await cleanup();
  delete (globalThis as { document?: unknown }).document;
  jest.restoreAllMocks();
});

it('M-1: a public 200 sent later does not cancel a private 401: the tab covers, asks, and the session ends', async () => {
  const mine = await send('/doctors/me');
  const specialties = await send('/specialties');
  await answer(specialties, 200);
  await answer(mine, 401, { code: 'UNAUTHENTICATED' });
  expect(covered()).toBeTruthy();
  await answer(waiting('/auth/me')[0], 401);
  expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'expired' });
  expect(covered()).toBeNull();
});

it('a slow 401 whose session is still there uncovers: nobody right is signed out', async () => {
  const older = await send('/walk-ins/mine');
  await answer(await send('/appointments'), 200);
  await answer(older, 401);
  await answer(waiting('/auth/me')[0], 200, me);
  expect(status()).toBe('signedIn');
  expect(covered()).toBeNull();
});

it('a 401 that cannot be checked stays covered, not signed out and not ignored', async () => {
  await answer(await send('/walk-ins/mine'), 401);
  waiting('/auth/me')[0].fail();
  await settle();
  expect(status()).toBe('signedIn');
  expect(screen.getByText(/We could not check your sign-in/)).toBeTruthy();
});

it('a second 401 during a check asks again after the first answer, never alongside it', async () => {
  await answer(await send('/a'), 401);
  await answer(await send('/b'), 401);
  expect(waiting('/auth/me')).toHaveLength(1);
  await answer(waiting('/auth/me')[0], 200, me);
  expect(covered()).toBeTruthy();
  await answer(waiting('/auth/me')[1], 401);
  expect(status()).toBe('signedOut');
});

it('6M-7 m-2: eight 401s together are one check and at most one more', async () => {
  const reads = [];
  for (let i = 0; i < 8; i += 1) reads.push(await send(`/r${i}`));
  for (const read of reads) await answer(read, 401);
  await answer(waiting('/auth/me')[0], 200, me);
  await answer(waiting('/auth/me')[1], 200, me);
  expect(waiting('/auth/me')).toHaveLength(2);
  expect(covered()).toBeNull();
});

it('6M-7 m-2: a 401 from the check is not undone by a later failure', async () => {
  await answer(await send('/a'), 401);
  await answer(await send('/b'), 401);
  await answer(waiting('/auth/me')[0], 401);
  expect(covered()).toBeTruthy();
  waiting('/auth/me')[1].fail();
  await settle();
  expect(status()).toBe('signedOut');
});

it('6M-7 m-2: a slow, older 401 is taken back by the success of the check after it', async () => {
  await answer(await send('/a'), 401);
  await answer(await send('/b'), 401);
  await answer(waiting('/auth/me')[0], 401);
  await answer(waiting('/auth/me')[1], 200, me);
  expect(status()).toBe('signedIn');
  expect(covered()).toBeNull();
});

it('6M-7 M-1: a save answered after someone else signed in is thrown away; nothing of the first person is stored', async () => {
  const save = api.PATCH('/patients/me', { body: {} }).then(({ data }) => queryClient.setQueryData(['patient-profile'], data));
  const failed = expect(save).rejects.toMatchObject({ status: 401, code: 'SIGN_IN_CHANGED' });
  await settle();
  const held = waiting('/patients/me')[0];
  await act(async () => { await session.signOut('user'); await session.signIn(null); });
  await answer(held, 200, { data: { first_name: 'Ana' } });
  await failed;
  expect(queryClient.getQueryData(['patient-profile'])).toBeUndefined();
});

it.each(['/auth/logout', '/auth/account/deletion-request', '/auth/login'])('6M-7 M-1: %s keeps its answer when the session ended first', async (path) => {
  const pending = session.fetch(new Request(`http://api.test/api/v1${path}`, { method: 'POST' }));
  await settle();
  await act(async () => { await session.signOut('expired'); });
  await answer(waiting(path)[0], 200);
  await expect(pending).resolves.toMatchObject({ status: 200 });
});

it('6M-7 m-3: a failed check of an earlier sign-in covers nothing for the next person', async () => {
  const found = recheckCookieSession();
  await settle();
  await act(async () => { await session.signOut('user'); await session.signIn(null); });
  waiting('/auth/me')[0].fail();
  await expect(found).resolves.toBe('unchanged');
});

it('6M-7 m-3: signing out empties the cache', async () => {
  queryClient.setQueryData(['patient-profile'], { first_name: 'Synthetic' });
  await act(async () => { await session.signOut('user'); });
  expect(queryClient.getQueryData(['patient-profile'])).toBeUndefined();
});

it('6M-7 n-2: news from another tab during start-up is checked once start-up is done', async () => {
  await cleanup();
  mockSent.length = 0;
  await act(async () => { await session.signOut('user'); });
  await render(<SessionProvider><Text>page</Text></SessionProvider>);
  await settle();
  await act(async () => { mockNews('signedOut'); });
  await answer(waiting('/auth/me')[0], 200, me);
  await answer(waiting('/auth/me')[1], 401);
  expect(status()).toBe('signedOut');
});

it('6M-7 n-4: the "could not check" cover asks again when the connection returns', async () => {
  await answer(await send('/a'), 401);
  waiting('/auth/me')[0].fail();
  await settle();
  await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
  await settle();
  await answer(waiting('/auth/me')[1], 200, me);
  expect(covered()).toBeNull();
});

it('m-1: a late 401 to an /auth/me sent before a new sign-in ends nothing and asks nothing', async () => {
  const old = await send('/auth/me');
  await act(async () => { await session.signOut('expired'); await session.signIn(null); });
  mockSent.length = 0;
  await answer(old, 401);
  expect(status()).toBe('signedIn');
  expect(mockSent).toHaveLength(0);
});

it('m-1: a check that began before the same account signed in again does not end the new session', async () => {
  const found = recheckCookieSession();
  await settle();
  await act(async () => { await session.signIn(null); });
  await answer(waiting('/auth/me')[0], 401);
  await expect(found).resolves.toBe('unchanged');
  expect(status()).toBe('signedIn');
});

it('m-2: a check that fails after the tab was signed out leaves no cover over the signed-out screen', async () => {
  await answer(await send('/a'), 401);
  await act(async () => { await session.signOut('expired'); });
  waiting('/auth/me')[0].fail();
  await settle();
  expect(covered()).toBeNull();
});

it('m-3: STEP_UP_REQUIRED is no doubt: the session stays and nothing is asked', async () => {
  await answer(await send('/payments'), 401, { code: 'STEP_UP_REQUIRED' });
  expect(status()).toBe('signedIn');
  expect(waiting('/auth/me')).toHaveLength(0);
});

it('m-3: a 401 with no readable body is checked like any other', async () => {
  await answer(await send('/a'), 401, '<html>');
  await answer(waiting('/auth/me')[0], 401);
  expect(status()).toBe('signedOut');
});

it('6M-7 n-1: MFA_REQUIRED is checked like any 401: /auth/me answers it too', async () => {
  await answer(await send('/a'), 401, { code: 'MFA_REQUIRED' });
  expect(status()).toBe('signedIn');
  await answer(waiting('/auth/me')[0], 401, { code: 'MFA_REQUIRED' });
  expect(status()).toBe('signedOut');
});

it.each(['/auth/login', '/auth/register', '/auth/refresh', '/auth/mfa/verify', '/auth/logout'])('m-6: a 401 from %s is the caller’s own answer', async (path) => {
  await answer(await send(path, 'POST'), 401);
  expect(status()).toBe('signedIn');
  expect(waiting('/auth/me')).toHaveLength(0);
});

it('the client’s own reads are covered by the same rule', async () => {
  void api.GET('/auth/me');
  await settle();
  await answer(waiting('/auth/me')[0], 401);
  expect(covered()).toBeTruthy();
  await answer(waiting('/auth/me')[1], 401);
  expect(status()).toBe('signedOut');
});

it('rule 1: only these files sign out, and no screen or feature does it as "expired"', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : files(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]));
  const root = `${__dirname}/../../..`;
  const signing = files(root).filter((f) => /session\??\.signOut/.test(readFileSync(f, 'utf8')));
  expect(signing.map((f) => f.slice(root.length + 1)).sort()).toEqual(['features/auth/api.ts', 'features/session/SessionCheck.tsx', 'features/session/SessionProvider.tsx']);
  for (const file of signing.filter((f) => !f.endsWith('SessionProvider.tsx'))) expect(readFileSync(file, 'utf8')).not.toContain("'expired'");
});
