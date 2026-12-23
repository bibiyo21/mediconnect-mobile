/** review-6w11: m-1 to m-3 and m-5. The real API client, SessionManager and SessionProvider over a fake server. Synthetic data only. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { requestAccountDeletion, settleDeletion, signOutDevice } from '@/features/auth/api';
import { OpenSessionNotice, SignOutBrowserButton } from '../OpenSessionNotice';
import { session } from '@/lib/api';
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
const mockTold = jest.fn();
let mockNews: (news: string) => void = () => {};
jest.mock('@/lib/tabs', () => ({
  canTellTabs: true,
  tellOtherTabs: (news = 'signedOut') => mockTold(news),
  onTabNews: (listener: (news: string) => void) => {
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
const me = (id: string) => ({ data: { id } });
const changed = { success: false, code: 'ACCOUNT_CHANGED', message: 'A different account is now signed in here.', errors: {} };
const CHECK = 'GET /auth/me';
const COOKIE = 'GET /sanctum/csrf-cookie';
const DELETION = 'POST /auth/account/deletion-request';
const STATUS = 'POST /auth/account/deletion-status';
const cookie = () => answer(waiting(COOKIE).at(-1)!, 204);
const outcomeOf = (work: Promise<unknown>) => work.then((value) => value ?? 'done', (error: { code?: string }) => error.code ?? error);
beforeEach(async () => {
  Object.assign(globalThis, { document: { visibilityState: 'visible', cookie: '', addEventListener: (name: string, fn: () => void) => (listeners[name] = fn), removeEventListener: () => {} } });
  window.addEventListener = ((name: string, fn: () => void) => (listeners[name] = fn)) as never;
  Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } });
  store.clear();
  session.deletionReceipt = null;
  session.unsent = 0;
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

const LOGOUT = 'POST /auth/logout';
const BUTTON = 'Sign out of this browser';
const person = (id: string, first: string) => ({ data: { id, email: `${id}@example.test`, profile: { first_name: first, last_name: 'Synthetic' } } });
const focus = async () => {
  await act(async () => listeners.focus());
  await settle();
};
const hear = async (news: string) => {
  await act(async () => mockNews(news));
  await settle();
};
const press = async () => {
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: BUTTON })); });
  await settle();
};
const refusedCover = async () => {
  await focus();
  await answer(waiting(CHECK)[0], 403);
  mockSent.length = 0;
};
/** The signed-out screen that says this browser is still signed in, to Ana. */
const stillOpen = async () => {
  await act(async () => { await session.signOut('unverified'); });
  await focus();
  await answer(waiting(CHECK)[0], 200, person('ana', 'Ana'));
  await cleanup();
  await render(<><OpenSessionNotice reason="stillOpen" /></>);
  mockSent.length = 0;
};

describe('m-1: "Sign out of this browser" never ends another person’s session', () => {
  it('on the cover: the browser is somebody else’s by now, so nothing is sent and the page starts over', async () => {
    await refusedCover();
    await press();
    await answer(waiting(CHECK)[0], 200, me('ben'));
    expect(waiting(COOKIE)).toHaveLength(0);
    // The button asks the cover to check again.
    await answer(waiting(CHECK)[1], 200, me('ben'));
    expect(reload).toHaveBeenCalled();
    expect(waiting(LOGOUT)).toHaveLength(0);
  });

  it('names whose session it is, and sends only while it is still that one', async () => {
    await stillOpen();
    expect(screen.getByText('This browser is still signed in to the account of Ana Synthetic.')).toBeTruthy();
    await press();
    await answer(waiting(CHECK)[0], 200, person('ben', 'Ben'));
    expect(waiting(COOKIE)).toHaveLength(0);
    expect(waiting(LOGOUT)).toHaveLength(0);
    expect(screen.getByText('This browser is still signed in to the account of Ben Synthetic.')).toBeTruthy();
    // Pressed again, knowing whose it is.
    await press();
    await answer(waiting(CHECK)[1], 200, person('ben', 'Ben'));
    await cookie();
    await answer(waiting(LOGOUT)[0], 200);
    expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'endedHere' });
  });

  it('ignores the late answer after a sign-in here, and aborts', async () => {
    await act(async () => { await session.signOut('refused'); });
    await cleanup();
    await render(<SignOutBrowserButton />);
    await press();
    await answer(waiting(CHECK).at(-1)!, 403);
    await cookie();
    await act(async () => { await session.signIn(null); });
    await answer(waiting(LOGOUT)[0], 200);
    expect(session.getState().status).toBe('signedIn');
  });

  it('sends nothing after a sign-in during its cookie request (m-5)', async () => {
    await act(async () => { await session.signOut('refused'); });
    await cleanup();
    await render(<SignOutBrowserButton />);
    await press();
    await answer(waiting(CHECK).at(-1)!, 403);
    await act(async () => { await session.signIn(null); });
    await cookie();
    expect(waiting(LOGOUT)).toHaveLength(0);
  });

  it('stops when another tab says somebody changed', async () => {
    await act(async () => { await session.signOut('refused'); });
    await cleanup();
    await render(<SessionProvider><SignOutBrowserButton /></SessionProvider>);
    await settle();
    mockSent.length = 0;
    await press();
    const check = waiting(CHECK)[0];
    await hear('changed');
    await answer(check, 403);
    expect(waiting(COOKIE)).toHaveLength(0);
    expect(waiting(LOGOUT)).toHaveLength(0);
  });

  it('tells the other tabs once it is done (m-5)', async () => {
    await refusedCover();
    await press();
    await answer(waiting(CHECK)[0], 403);
    await cookie();
    await answer(waiting(LOGOUT)[0], 200);
    expect(mockTold).toHaveBeenCalledWith('signedOut');
  });

  it('keeps the deletion warning after it (m-5)', async () => {
    session.deletionReceipt = 'r';
    await act(async () => { await session.signOut('endedHere'); });
    expect(session.getState().signOutReason).toBe('deletionUnconfirmed');
  });
});

describe('m-2: a deletion asked for in another tab', () => {
  const ends = async () => {
    await focus();
    await answer(waiting(CHECK)[0], 401);
  };

  it('nobody here is told to sign in again', async () => {
    await hear('deleting');
    await hear('changed');
    await answer(waiting(CHECK)[0], 401);
    expect(session.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'deletionElsewhere' });
    await cleanup();
    await render(<OpenSessionNotice reason={session.getState().signOutReason} />);
    expect(screen.getByText(/signing in cancels a deletion/)).toBeTruthy();
    expect(screen.queryByText(/please sign in again/i)).toBeNull();
  });

  it('a refused request takes the warning back', async () => {
    await hear('deleting');
    await hear('kept');
    await ends();
    expect(session.getState().signOutReason).toBe('expired');
  });

  it('the asking tab tells "deleting", and "kept" after a refusal', async () => {
    const work = outcomeOf(requestAccountDeletion('synthetic-password'));
    await settle();
    await cookie();
    expect(mockTold).toHaveBeenCalledWith('deleting');
    await answer(waiting(DELETION)[0], 422, { code: 'VALIDATION_FAILED', errors: {} });
    await work;
    expect(mockTold).toHaveBeenLastCalledWith('kept');
  });

  it('a late answer of the session’s own question is not read for the next person (m-5)', async () => {
    session.deletionReceipt = 'r';
    const asking = settleDeletion();
    await settle();
    await cookie();
    await act(async () => { await session.signIn(null); });
    await answer(waiting(STATUS)[0], 200, { data: { received: true, deletion_scheduled_for: '2027-01-22T00:00:00Z' } });
    await asking;
    expect(session.getState().status).toBe('signedIn');
  });

  it('a late answer to the request does not end a new sign-in (m-5)', async () => {
    const work = outcomeOf(requestAccountDeletion('synthetic-password'));
    await settle();
    await cookie();
    await act(async () => { await session.signIn(null); });
    await answer(waiting(DELETION)[0], 200, { data: { deletion_scheduled_for: '2027-01-22T00:00:00Z' } });
    await work;
    expect(session.getState().status).toBe('signedIn');
  });
});

describe('m-3: the "not carried out" notice', () => {
  const SAID = 'Another account is now signed in here. Your last action was not carried out.';
  const startOver = async () => {
    await cleanup();
    await render(<SessionProvider><Text>page</Text></SessionProvider>);
    await settle();
  };
  const pressSave = async () => {
    void signOutDevice('d1').catch(() => undefined);
    await settle();
  };

  it('is said when the check answers before the CSRF cookie, and goes at sign-out', async () => {
    await focus();
    await pressSave();
    await answer(waiting(CHECK)[0], 200, me('ben'));
    expect(reload).toHaveBeenCalled();
    await startOver();
    expect(screen.getByText(SAID)).toBeTruthy();
    await act(async () => { await session.signOut('expired'); });
    expect(screen.queryByText(SAID)).toBeNull();
  });

  it('is not said for an earlier action once the same person was confirmed (m-5)', async () => {
    await focus();
    await pressSave();
    await cookie();
    await answer(waiting(CHECK)[0], 200, me('ana'));
    await focus();
    await answer(waiting(CHECK)[1], 200, me('ben'));
    expect(store.size).toBe(0);
  });

  it('a refused read is not an action (m-5)', async () => {
    void session.fetch('http://localhost:8000/api/v1/patients/me').catch(() => undefined);
    await settle();
    await answer(waiting('GET /patients/me')[0], 409, changed);
    await answer(waiting(CHECK)[0], 200, me('ben'));
    expect(reload).toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it('a save stopped after a failed check is one (m-5)', async () => {
    await focus();
    await answer(waiting(CHECK)[0], 503);
    await pressSave();
    await cookie();
    await focus();
    await answer(waiting(CHECK)[1], 200, me('ben'));
    expect(store.size).toBe(1);
  });
});
