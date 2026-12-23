/**
 * Web session rule 7: every request names the account the tab shows, and 409 ACCOUNT_CHANGED is a doubt. The real API
 * client, SessionManager and SessionProvider over a fake server. Synthetic data only.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { fetchMe, hasCookieSession, requestAccountDeletion, DeletionUnconfirmed, signIn, signOut, signOutDevice } from '@/features/auth/api';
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
const listeners: Record<string, () => void> = {};
const store = new Map<string, string>();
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
  Object.assign(globalThis, { document: { visibilityState: 'visible', cookie: '', addEventListener: (name: string, fn: () => void) => (listeners[name] = fn), removeEventListener: () => {} } });
  window.addEventListener = ((name: string, fn: () => void) => (listeners[name] = fn)) as never;
  Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } });
  store.clear();
  session.deletionReceipt = null;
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

it('every request names the account shown, fetchMe too (review-6m10 n-1); the session check does not', async () => {
  await save();
  expect(waiting(WRITE)[0].account).toBe('ana');
  void fetchMe().catch(() => undefined);
  await settle();
  expect(waiting(CHECK)[0].account).toBe('ana');
  await act(async () => listeners.focus());
  await settle();
  expect(waiting(CHECK)[1].account).toBeNull();
  await answer(waiting(CHECK)[1], 200, me('ana'));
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
const askToDelete = async () => {
  const outcome = outcomeOf(requestAccountDeletion('synthetic-password'));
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
  const first = await askToDelete();
  await cookie();
  const receipt = receiptOf(waiting(DELETION)[0]);
  await lose(waiting(DELETION)[0]);
  await cookie();
  await lose(waiting(STATUS)[0]);
  await expect(first.outcome).resolves.toBeInstanceOf(DeletionUnconfirmed);
  expect(session.getState().status).toBe('signedIn');

  const second = await askToDelete();
  await cookie();
  await answer(waiting(STATUS)[1], 200, received);
  await expect(second.outcome).resolves.toBe('2027-01-22T00:00:00Z');
  expect(receiptOf(waiting(STATUS)[1])).toBe(receipt);
  expect(waiting(DELETION)).toHaveLength(1);
});

/** Both answers lost: the receipt stays with the session. */
const loseBoth = async () => {
  const { outcome } = await askToDelete();
  await cookie();
  const receipt = receiptOf(waiting(DELETION).at(-1)!);
  await lose(waiting(DELETION).at(-1)!);
  await cookie();
  await lose(waiting(STATUS).at(-1)!);
  await outcome;
  mockSent.length = 0;
  return receipt;
};
/** The browser is looked at again and the session is gone. */
const expire = async () => {
  await act(async () => listeners.focus());
  await settle();
  await answer(waiting(CHECK)[0], 401);
};

describe('review-6m10 m-1: the refused cover', () => {
  const refuse = async () => {
    await act(async () => listeners.focus());
    await settle();
    await answer(waiting(CHECK)[0], 403);
    mockSent.length = 0;
  };

  it('"Sign out of this browser" sends one sign-out, naming nobody', async () => {
    await refuse();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Sign out of this browser' })); });
    await settle();
    await answer(waiting(CHECK)[0], 403);
    await cookie();
    expect(waiting('POST /auth/logout')).toHaveLength(1);
    expect(waiting('POST /auth/logout')[0].account).toBeNull();
    await answer(waiting('POST /auth/logout')[0], 200);
    expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'endedHere' });
  });

  it('any other write is still stopped', async () => {
    await refuse();
    const { outcome } = await save();
    await expect(outcome).resolves.toBe('SIGN_IN_CHANGED');
    expect(waiting(WRITE)).toHaveLength(0);
  });
});

describe('review-6m10 m-2: a deletion that may have been received', () => {
  it.each([
    ['says no', (sent: Sent) => answer(sent, 200, { data: { received: false } }), 'deletionUnconfirmed'],
    ['gives no answer', lose, 'deletionUnconfirmed'],
    ['says yes', (sent: Sent) => answer(sent, 200, received), 'deletionRequested'],
  ] as const)('the session ends and the server %s: nobody is told to sign in again', async (_, respond, reason) => {
    const receipt = await loseBoth();
    await expire();
    expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'deletionUnconfirmed' });
    await cookie();
    expect(waiting(STATUS)).toHaveLength(1);
    expect(receiptOf(waiting(STATUS)[0])).toBe(receipt);
    await respond(waiting(STATUS)[0]);
    expect(session.getState().signOutReason).toBe(reason);
    // An answer forgets the receipt; without one it is kept until the next sign-in or a reload.
    expect(session.deletionReceipt === null).toBe(respond !== lose);
  });

  it('the next sign-in forgets the receipt', async () => {
    await loseBoth();
    await act(async () => { await session.signIn(null); });
    expect(session.deletionReceipt).toBeNull();
    await act(async () => { await session.signOut('expired'); });
    expect(session.getState().signOutReason).toBe('expired');
  });

  it('a repeat answered 401 keeps the receipt: the first request may have been received', async () => {
    const receipt = await loseBoth();
    const { outcome } = await askToDelete();
    await cookie();
    await lose(waiting(STATUS)[0]);
    await cookie();
    await answer(waiting(DELETION)[0], 401);
    await outcome;
    expect(session.deletionReceipt).toBe(receipt);
  });

  it('m-4: a definite refusal gets a new receipt, and a fresh CSRF cookie goes before the status question', async () => {
    const first = await askToDelete();
    await cookie();
    const receipt = receiptOf(waiting(DELETION)[0]);
    await answer(waiting(DELETION)[0], 422, { code: 'VALIDATION_FAILED', errors: {} });
    await first.outcome;
    await askToDelete();
    await cookie();
    expect(receiptOf(waiting(DELETION)[1])).not.toBe(receipt);
    const cookies = waiting(COOKIE).length;
    await lose(waiting(DELETION)[1]);
    expect(waiting(COOKIE)).toHaveLength(cookies + 1);
    expect(waiting(STATUS)).toHaveLength(0);
  });

  it('m-4: "received: false" is not taken as a yes', async () => {
    const { outcome } = await askToDelete();
    await cookie();
    await lose(waiting(DELETION)[0]);
    await cookie();
    await answer(waiting(STATUS)[0], 200, { data: { received: false, deletion_scheduled_for: '2027-01-22T00:00:00Z' } });
    await expect(outcome).resolves.toBeInstanceOf(DeletionUnconfirmed);
    expect(session.getState().status).toBe('signedIn');
  });

  it('m-4: the answer to the question counts when the session ended first', async () => {
    const { outcome } = await askToDelete();
    await cookie();
    await lose(waiting(DELETION)[0]);
    await cookie();
    await act(async () => { await session.signOut('user'); });
    await answer(waiting(STATUS)[0], 200, received);
    await expect(outcome).resolves.toBe('2027-01-22T00:00:00Z');
  });
});

describe('review-6m10 m-3: after a refused write', () => {
  const SAID = 'Another account is now signed in here. Your last action was not carried out.';
  const startOver = async () => {
    await cleanup();
    await render(<SessionProvider><Text>page</Text></SessionProvider>);
    await settle();
  };

  it('the new page says once that the action did not happen, keeping only a flag', async () => {
    await save();
    await answer(waiting(WRITE)[0], 409, changed);
    await answer(waiting(CHECK)[0], 200, me('ben'));
    expect(reload).toHaveBeenCalled();
    expect([...store.values()]).toEqual(['1']);
    await startOver();
    expect(screen.getByText(SAID)).toBeTruthy();
    expect(store.size).toBe(0);
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Dismiss' })); });
    expect(screen.queryByText(SAID)).toBeNull();
  });

  it('says it for a save stopped before it was sent', async () => {
    await act(async () => listeners.focus());
    await settle();
    const { outcome } = await save();
    await answer(waiting(CHECK)[0], 200, me('ben'));
    await outcome;
    await startOver();
    expect(screen.getByText(SAID)).toBeTruthy();
  });

  it('says nothing when no action was lost', async () => {
    await act(async () => listeners.focus());
    await settle();
    await answer(waiting(CHECK)[0], 200, me('ben'));
    expect(reload).toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it('n-3: a save stopped because nobody could be confirmed says so', async () => {
    await act(async () => listeners.focus());
    await settle();
    await answer(waiting(CHECK)[0], 503);
    const work = signOutDevice('d1').catch((error: Error) => error.message);
    await settle();
    await cookie();
    await expect(work).resolves.toBe('We could not confirm who is signed in, so nothing was sent.');
  });
});

it('m-4: a window where someone just signed in names them on the next write', async () => {
  await act(async () => { await session.signOut('user'); });
  const signing = signIn('ana@example.test', 'synthetic-password');
  await settle();
  await cookie();
  await answer(waiting('POST /auth/login')[0], 200, { success: true, data: { user: { id: 'ben' }, device_id: 'd', mfa: { setup_required: false } } });
  await signing;
  mockSent.length = 0;
  await save();
  expect(waiting(WRITE)[0].account).toBe('ben');
});

it('m-4: a late start-up answer does not rename the account', async () => {
  const late = hasCookieSession();
  await settle();
  await act(async () => { await session.signIn(null); });
  session.account = 'ben';
  await answer(waiting(CHECK)[0], 200, me('ana'));
  await late;
  expect(session.account).toBe('ben');
});

it('m-4: an answer to an older check does not clear a newer doubt', async () => {
  const manager = new SessionManager('http://api.test/api/v1');
  const older = manager.doubtAccount();
  manager.doubtAccount();
  manager.confirmAccount(older);
  manager.endCheck();
  await expect(manager.accountConfirmed()).resolves.toBe(false);
});
