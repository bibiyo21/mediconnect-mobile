/**
 * Web session rule 7: every request names the account the tab shows, and 409 ACCOUNT_CHANGED is a doubt. The real API
 * client, SessionManager and SessionProvider over a fake server. Synthetic data only.
 */
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { fetchMe, requestAccountDeletion, DeletionUnconfirmed, signOut, signOutDevice } from '@/features/auth/api';
import { session } from '@/lib/api';
import { SessionManager } from '@/lib/session';
import { SessionProvider } from '../SessionProvider';

interface Sent {
  call: string;
  account: string | null;
  body: string;
  answer: (status: number, body?: unknown) => void;
  fail: () => void;
}
const mockSent: Sent[] = [];
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('@/lib/tabs', () => ({ canTellTabs: true, tellOtherTabs: () => {}, onTabNews: () => () => {} }));
// Both read a real browser's address when loaded as the web build.
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('@/components/ui/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
// The session picks cookie mode when it is created, so the platform is set before it loads.
jest.mock('@/lib/api', () => {
  jest.requireActual('react-native').Platform.OS = 'web';
  return jest.requireActual('@/lib/api');
});

const reload = jest.fn();
const realFetch = globalThis.fetch;
const added = window.addEventListener;
const removed = window.removeEventListener;
const location = window.location;

const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const waiting = (call: string) => mockSent.filter((s) => s.call === call);
const answer = async (sent: Sent, status: number, body?: unknown) => {
  sent.answer(status, body);
  await settle();
};
const lose = async (sent: Sent) => {
  sent.fail();
  await settle();
};
const me = (id: string) => ({ data: { id } });
const changed = { success: false, code: 'ACCOUNT_CHANGED', message: 'A different account is now signed in here.', errors: {} };
const WRITE = 'DELETE /auth/devices/d1';
const CHECK = 'GET /auth/me';
const COOKIE = 'GET /sanctum/csrf-cookie';
const DELETION = 'POST /auth/account/deletion-request';
const STATUS = 'POST /auth/account/deletion-status';
const cookie = () => answer(waiting(COOKIE).at(-1)!, 204);
const outcomeOf = (work: Promise<unknown>) => work.then((value) => value ?? 'done', (error: { code?: string }) => error.code ?? error);
const save = async () => {
  const outcome = outcomeOf(signOutDevice('d1'));
  await settle();
  await cookie();
  return { outcome };
};

beforeEach(async () => {
  Object.assign(globalThis, { document: { visibilityState: 'visible', cookie: '', addEventListener: () => {}, removeEventListener: () => {} } });
  window.addEventListener = (() => {}) as never;
  window.removeEventListener = (() => {}) as never;
  Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
  globalThis.fetch = (async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const body = await request.clone().text();
    return new Promise<Response>((resolve, reject) => {
      mockSent.push({
        call: `${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`,
        account: request.headers.get('X-Account-Id'),
        body,
        answer: (status, json) => resolve(new Response(status === 204 ? null : JSON.stringify(json ?? {}), { status, headers: { 'Content-Type': 'application/json' } })),
        fail: () => reject(new TypeError('offline')),
      });
    });
  }) as typeof fetch;
  mockSent.length = 0;
  await act(async () => { await session.signOut('user'); });
  await render(<SessionProvider><Text>page</Text></SessionProvider>);
  await settle();
  await answer(waiting(CHECK)[0], 200, me('ana'));
  mockSent.length = 0;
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

it('a write and sign-out name the account shown; the session check does not', async () => {
  await save();
  expect(waiting(WRITE)[0].account).toBe('ana');
  void fetchMe().catch(() => undefined);
  await settle();
  expect(waiting(CHECK)[0].account).toBeNull();
  void signOut().catch(() => undefined);
  await settle();
  await cookie();
  expect(waiting('POST /auth/logout')[0].account).toBe('ana');
});

it('names nobody once signed out', async () => {
  await act(async () => { await session.signOut('unverified'); });
  void session.fetch('http://localhost:8000/api/v1/auth/logout', { method: 'POST' });
  await settle();
  expect(waiting('POST /auth/logout')[0].account).toBeNull();
});

it('409 ACCOUNT_CHANGED covers the page, asks who is signed in, starts over, and sends nothing again', async () => {
  const { outcome } = await save();
  await answer(waiting(WRITE)[0], 409, changed);
  await expect(outcome).resolves.toBe('ACCOUNT_CHANGED');
  expect(screen.getByText('Checking your sign-in')).toBeTruthy();
  await answer(waiting(CHECK)[0], 200, me('ben'));
  expect(reload).toHaveBeenCalled();
  expect(waiting(WRITE)).toHaveLength(1);
});

it('a save pressed while the 409 is being checked waits, and is stopped for another account', async () => {
  const first = await save();
  await answer(waiting(WRITE)[0], 409, changed);
  await first.outcome;
  const { outcome } = await save();
  expect(waiting(WRITE)).toHaveLength(1);
  await answer(waiting(CHECK)[0], 200, me('ben'));
  await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
  expect(waiting(WRITE)).toHaveLength(1);
});

it('an ordinary 409 covers nothing', async () => {
  await save();
  await answer(waiting(WRITE)[0], 409, { ...changed, code: 'INVALID_STATE_TRANSITION' });
  expect(waiting(CHECK)).toHaveLength(0);
});

it('phones send no account header: their own token names the account', async () => {
  const sent: (string | null)[] = [];
  const phone = new SessionManager('http://api.test/api/v1', async (request) => (sent.push(request.headers.get('X-Account-Id')), new Response('{}')), { load: async () => null, save: async () => {}, clear: async () => {} }, 'token');
  await phone.signIn({ access_token: 't', refresh_token: 'r', device_id: 'd' });
  phone.account = 'ana';
  await phone.fetch('http://api.test/api/v1/patients/me');
  expect(sent).toEqual([null]);
});

const receiptOf = (sent: Sent) => (JSON.parse(sent.body) as { receipt: string }).receipt;
const askToDelete = async (pending: { receipt?: string } = {}) => {
  const outcome = outcomeOf(requestAccountDeletion('synthetic-password', pending));
  await settle();
  return { outcome };
};
const received = { data: { received: true, deletion_scheduled_for: '2027-01-22T00:00:00Z' } };

it('a lost answer to a deletion request is asked about, with the same receipt, and nobody is sent to sign in', async () => {
  const { outcome } = await askToDelete();
  await cookie();
  const receipt = receiptOf(waiting(DELETION)[0]);
  expect(receipt).toMatch(/^[0-9a-f-]{36}$/);
  await lose(waiting(DELETION)[0]);
  await cookie();
  expect(receiptOf(waiting(STATUS)[0])).toBe(receipt);
  await answer(waiting(STATUS)[0], 200, received);
  await expect(outcome).resolves.toBe('2027-01-22T00:00:00Z');
  expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'deletionRequested' });
});

it('no answer to the question either: nothing is claimed, and the next press asks first with the receipt kept', async () => {
  const pending: { receipt?: string } = {};
  const first = await askToDelete(pending);
  await cookie();
  const receipt = receiptOf(waiting(DELETION)[0]);
  await lose(waiting(DELETION)[0]);
  await cookie();
  await lose(waiting(STATUS)[0]);
  await expect(first.outcome).resolves.toBeInstanceOf(DeletionUnconfirmed);
  expect(session.getState().status).toBe('signedIn');

  const second = await askToDelete(pending);
  await cookie();
  await answer(waiting(STATUS)[1], 200, received);
  await expect(second.outcome).resolves.toBe('2027-01-22T00:00:00Z');
  expect(receiptOf(waiting(STATUS)[1])).toBe(receipt);
  expect(waiting(DELETION)).toHaveLength(1);
});
