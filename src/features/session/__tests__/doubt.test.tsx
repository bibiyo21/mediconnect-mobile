/**
 * The web session rules (lib/session.ts), with the real SessionManager, API client and SessionProvider over a fake
 * server: a doubtful 401 is checked, never dropped and never trusted (review-7m4b M-1, m-1 to m-3, m-6). Synthetic data only.
 */
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { recheckCookieSession } from '@/features/auth/api';
import { api, session } from '@/lib/api';
import { SessionProvider } from '../SessionProvider';

interface Sent {
  path: string;
  answer: (status: number, body?: unknown) => void;
  fail: () => void;
}
const mockSent: Sent[] = [];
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

it('a second 401 during a check asks again, and only the newer answer counts', async () => {
  await answer(await send('/a'), 401);
  await answer(await send('/b'), 401);
  const [first, second] = waiting('/auth/me');
  await answer(first, 200, me);
  expect(covered()).toBeTruthy();
  await answer(second, 401);
  expect(status()).toBe('signedOut');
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

it('m-3: MFA_REQUIRED ends the session at once', async () => {
  await answer(await send('/a'), 401, { code: 'MFA_REQUIRED' });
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

it('rule 1: no screen or feature signs out as "expired" by itself', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : files(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]));
  const offenders = files(`${__dirname}/../../..`)
    .filter((f) => !/lib\/session\.ts$|SessionProvider\.tsx$/.test(f))
    .filter((f) => readFileSync(f, 'utf8').includes("signOut('expired')"));
  expect(offenders).toEqual([]);
});
