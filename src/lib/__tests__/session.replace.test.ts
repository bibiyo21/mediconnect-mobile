/** One sign-in at a time, never on top of another, and no answer read across an account change (verify-phone20 V-1, HAG-173). */
import { SessionManager, type SessionState } from '../session';
import type { StoredSession } from '../tokenStore';

const API = 'https://api.test/api/v1';
const tokens = (who: string) => ({ access_token: `${who}-access`, refresh_token: `${who}-refresh`, device_id: `${who}-device` });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function memoryStore() {
  let value: StoredSession | null = null;
  return {
    load: jest.fn(async () => value),
    save: jest.fn(async (s: StoredSession) => void (value = s)),
    clear: jest.fn(async () => void (value = null)),
    get current() {
      return value;
    },
  };
}

/** A response whose headers are there and whose body arrives when `release` is called. */
function slowBody(status: number, body: unknown) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const response = json(status, body);
  response.text = () => held.then(() => JSON.stringify(body));
  response.json = () => held.then(() => body);
  return { response, release };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe.each(['token', 'cookie'] as const)('%s: a sign-in while someone is signed in', (mode) => {
  it('signs the earlier one out first', async () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), mode);
    await session.signIn(mode === 'token' ? tokens('ana') : null);
    session.account = 'ana';
    const seen: [SessionState['status'], string | null][] = [];
    session.subscribe(({ status }) => seen.push([status, session.account]));
    const before = session.epoch;

    await session.signIn(mode === 'token' ? tokens('ben') : null);

    expect(seen).toEqual([['signedOut', null], ['signedIn', null]]);
    expect(session.epoch).toBeGreaterThan(before);
  });
});

it('two sign-ins that answer together are taken one after the other, and the later one stays', async () => {
  const store = memoryStore();
  const session = new SessionManager(API, jest.fn(), store, 'token');
  await session.signIn(null);
  await session.signOut('user');
  let free!: () => void;
  store.save.mockImplementationOnce(() => new Promise<undefined>((resolve) => (free = () => resolve(undefined))));
  const seen: string[] = [];
  session.subscribe(({ status }) => seen.push(status));

  const first = session.signIn(tokens('ana'));
  const second = session.signIn(tokens('ben'));
  await settle();
  free();
  await Promise.all([first, second]);

  expect(seen).toEqual(['signedIn', 'signedOut', 'signedIn']);
  expect(store.current?.refreshToken).toBe('ben-refresh');
  expect(await session.currentAccessToken()).toBe('ben-access');
});

describe('phones: a sign-in that replaces a signed-in session', () => {
  async function replace(ending: () => Promise<Response>) {
    const sent: string[] = [];
    const session = new SessionManager(API, jest.fn(async (req: Request) => (sent.push(`${new URL(req.url).pathname} ${req.headers.get('Authorization')}`), ending())), memoryStore(), 'token');
    await session.signIn(tokens('ana'));
    await session.signIn(tokens('ben'));
    await settle();
    return { session, sent };
  }

  it('ends the replaced one on the server, with its own token', async () => {
    const { sent } = await replace(async () => json(200, {}));
    expect(sent).toEqual(['/api/v1/auth/logout Bearer ana-access']);
  });

  it.each([
    ['fails', () => Promise.reject(new TypeError('offline'))],
    ['never answers', () => new Promise<Response>(() => undefined)],
  ])('is not held up by an ending that %s', async (_, ending) => {
    const { session } = await replace(ending);
    expect(session.getState()).toEqual({ status: 'signedIn', signOutReason: null });
    expect(await session.currentAccessToken()).toBe('ben-access');
  });

  it('after a restart, renews the replaced session once to end it', async () => {
    const store = memoryStore();
    await store.save({ refreshToken: 'ana-refresh', deviceId: 'ana-device' });
    const sent: string[] = [];
    const session = new SessionManager(API, jest.fn(async (req: Request) => {
      sent.push(`${new URL(req.url).pathname} ${req.headers.get('Authorization') ?? (await req.clone().json()).refresh_token}`);
      return json(200, { data: { tokens: { access_token: 'ana-new' } } });
    }), store, 'token');
    await session.restore(async () => false);

    await session.signIn(tokens('ben'));
    await settle();

    expect(sent).toEqual(['/api/v1/auth/refresh ana-refresh', '/api/v1/auth/logout Bearer ana-new']);
    expect(store.current?.refreshToken).toBe('ben-refresh');
  });
});

describe('the most recent press wins', () => {
  it('web: a new press aborts the older request, so its cookie does not arrive', () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), 'cookie');
    const older = session.newAttempt();
    const newer = session.newAttempt();
    expect([older.stale, older.signal.aborted, newer.stale, newer.signal.aborted]).toEqual([true, true, false, false]);
  });

  it('phones: the older request is left to answer, so the session it opened can be ended', () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), 'token');
    const older = session.newAttempt();
    session.newAttempt();
    expect([older.stale, older.signal.aborted]).toEqual([true, false]);
  });

  it('web, too late to abort: the whole older answer is here, so the earlier person goes and everything of theirs', async () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), 'cookie');
    const older = session.newAttempt();
    session.newAttempt();
    await session.signIn(null);
    session.account = 'first';
    const seen: string[] = [];
    session.subscribe(({ status }) => seen.push(status));

    await expect(session.signIn(null, older)).resolves.toBe(true);

    expect(seen).toEqual(['signedOut', 'signedIn']);
    expect(session.account).toBeNull();
  });
});

it('phones: a token the secure storage refuses is not kept, and the session it opened is ended (verify-signin23 N-3)', async () => {
  const store = memoryStore();
  store.save.mockRejectedValueOnce(new Error('keychain'));
  const sent: string[] = [];
  const session = new SessionManager(API, jest.fn(async (req: Request) => (sent.push(`${new URL(req.url).pathname} ${req.headers.get('Authorization')}`), json(200, {}))), store, 'token');

  await expect(session.signIn(tokens('ana'))).rejects.toThrow('keychain');
  await settle();

  expect(session.getState().status).toBe('signedOut');
  expect(await session.currentAccessToken()).toBeNull();
  expect(sent).toEqual(['/api/v1/auth/logout Bearer ana-access']);
});

it('a failed sign-in does not stop the next one', async () => {
  const store = memoryStore();
  store.save.mockRejectedValueOnce(new Error('keychain'));
  const session = new SessionManager(API, jest.fn(), store, 'token');
  await expect(session.signIn(tokens('ana'))).rejects.toThrow('keychain');
  await session.signIn(tokens('ben'));
  expect(session.getState().status).toBe('signedIn');
});

it('a request that brings its own token keeps it: the limited session is ended, not the signed-in one', async () => {
  const sent: (string | null)[] = [];
  const session = new SessionManager(API, jest.fn(async (req: Request) => (sent.push(req.headers.get('Authorization')), json(401, { code: 'UNAUTHENTICATED' }))), memoryStore(), 'token');
  await session.signIn(tokens('ana'));

  await session.fetch(new Request(`${API}/auth/logout`, { method: 'POST', headers: { Authorization: 'Bearer limited' } }));

  expect(sent).toEqual(['Bearer limited']);
  expect(session.getState().status).toBe('signedIn');
});

describe.each(['token', 'cookie'] as const)('%s: an answer whose body is still arriving (HAG-173)', (mode) => {
  async function ask(status: number) {
    const slow = slowBody(status, { data: [{ file: 'Ana PRC.pdf' }] });
    const session = new SessionManager(API, jest.fn(async () => slow.response), memoryStore(), mode);
    await session.signIn(mode === 'token' ? tokens('ana') : null);
    const read = session.fetch(new Request(`${API}/doctors/me/credentials`)).then((response) => response.json());
    read.catch(() => undefined);
    await settle();
    return { session, read, release: slow.release };
  }

  it('is dropped after a sign-out', async () => {
    const { session, read, release } = await ask(200);
    await session.signOut('user');
    release();
    await expect(read).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });
  });

  it('is dropped after another sign-in', async () => {
    const { session, read, release } = await ask(200);
    await session.signIn(mode === 'token' ? tokens('ben') : null);
    release();
    await expect(read).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });
  });

  it('arrives whole when nothing changed', async () => {
    const { read, release } = await ask(200);
    release();
    await expect(read).resolves.toEqual({ data: [{ file: 'Ana PRC.pdf' }] });
  });
});

it('an answer without a body is still an answer', async () => {
  const session = new SessionManager(API, jest.fn(async () => new Response(null, { status: 204 })), memoryStore(), 'token');
  await session.signIn(tokens('ana'));
  const response = await session.fetch(new Request(`${API}/auth/devices/1`, { method: 'DELETE' }));
  expect(response.status).toBe(204);
});
