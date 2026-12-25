import { SessionManager } from '../session';
import type { StoredSession } from '../tokenStore';

const API = 'https://api.test/api/v1';

function memoryStore(initial: StoredSession | null = null) {
  let value = initial;
  return {
    load: jest.fn(async () => value),
    save: jest.fn(async (s: StoredSession) => void (value = s)),
    clear: jest.fn(async () => void (value = null)),
    get current() {
      return value;
    },
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const refreshed = (n: number) => json(200, { success: true, data: { tokens: { access_token: `access-${n}`, refresh_token: `refresh-${n}` }, device_id: 'device-1' } });

describe('SessionManager (native token mode)', () => {
  it('restores a signed-in state from a stored refresh token', async () => {
    const store = memoryStore({ refreshToken: 'r0', deviceId: 'd' });
    const session = new SessionManager(API, jest.fn(), store, 'token');
    await session.restore(async () => false);
    expect(session.getState()).toEqual({ status: 'signedIn', signOutReason: null });
  });

  it('starts signed out without a stored token', async () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), 'token');
    await session.restore(async () => true);
    expect(session.getState().status).toBe('signedOut');
  });

  it('refreshes once for concurrent 401s and retries each request with the new token (single-flight)', async () => {
    const store = memoryStore();
    let refreshCalls = 0;
    const baseFetch = jest.fn(async (req: Request) => {
      if (req.url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        expect(await req.json()).toEqual({ refresh_token: 'refresh-0' });
        return refreshed(1);
      }
      return req.headers.get('Authorization') === 'Bearer access-1' ? json(200, { ok: true }) : json(401, { code: 'UNAUTHENTICATED' });
    });
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'device-1' });

    const responses = await Promise.all([session.fetch(new Request(`${API}/auth/me`)), session.fetch(new Request(`${API}/auth/devices`))]);

    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(refreshCalls).toBe(1);
    expect(store.current).toEqual({ refreshToken: 'refresh-1', deviceId: 'device-1' });
  });

  it('signs out with reason "expired" and clears secure storage when the refresh is rejected', async () => {
    const store = memoryStore();
    const baseFetch = jest.fn(async (req: Request) => (req.url.endsWith('/auth/refresh') ? json(401, { code: 'REFRESH_TOKEN_INVALID' }) : json(401, {})));
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });

    const response = await session.fetch(new Request(`${API}/auth/me`));

    expect(response.status).toBe(401);
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'expired' });
    expect(store.clear).toHaveBeenCalled();
  });

  it('keeps the session when the refresh fails because the device is offline', async () => {
    const store = memoryStore();
    const baseFetch = jest.fn(async (req: Request) => {
      if (req.url.endsWith('/auth/refresh')) throw new TypeError('Network request failed');
      return json(401, {});
    });
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });

    await session.fetch(new Request(`${API}/auth/me`));

    expect(session.getState().status).toBe('signedIn');
    expect(store.current).toEqual({ refreshToken: 'r', deviceId: 'd' });
  });

  it.each([429, 500, 503])('keeps the session and the stored token when the refresh gets a %i', async (status) => {
    const store = memoryStore();
    const baseFetch = jest.fn(async (req: Request) => (req.url.endsWith('/auth/refresh') ? json(status, {}) : json(401, {})));
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });

    const response = await session.fetch(new Request(`${API}/auth/me`));

    expect(response.status).toBe(401);
    expect(session.getState().status).toBe('signedIn');
    expect(store.current).toEqual({ refreshToken: 'r', deviceId: 'd' });
  });

  it('keeps the session when the refresh response is not JSON (e.g. a proxy error page)', async () => {
    const store = memoryStore();
    const baseFetch = jest.fn(async (req: Request) => (req.url.endsWith('/auth/refresh') ? new Response('<html>Bad gateway</html>', { status: 200 }) : json(401, {})));
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });

    await expect(session.fetch(new Request(`${API}/auth/me`))).resolves.toHaveProperty('status', 401);
    expect(session.getState().status).toBe('signedIn');
    expect(store.current).toEqual({ refreshToken: 'r', deviceId: 'd' });
  });

  it('discards a refresh that finishes after the user signed out (nothing written back to secure storage)', async () => {
    const store = memoryStore();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const baseFetch = jest.fn(async (req: Request) => {
      if (req.url.endsWith('/auth/refresh')) {
        await gate;
        return refreshed(1);
      }
      return json(401, {});
    });
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'device-1' });

    const pending = session.fetch(new Request(`${API}/auth/me`));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await session.signOut('user');
    release();
    await pending;

    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
    expect(store.current).toBeNull();
    expect(baseFetch).toHaveBeenCalledTimes(2); // the request and the refresh; no retry with the discarded token
  });

  it('never refreshes on a failed login (no retry loop on auth endpoints)', async () => {
    const baseFetch = jest.fn(async () => json(401, {}));
    const session = new SessionManager(API, baseFetch, memoryStore(), 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });

    await session.fetch(new Request(`${API}/auth/login`, { method: 'POST' }));

    expect(baseFetch).toHaveBeenCalledTimes(1);
  });

  it('refreshes before the first request after a cold start (no access token in memory)', async () => {
    const store = memoryStore({ refreshToken: 'refresh-0', deviceId: 'device-1' });
    const seen: string[] = [];
    const baseFetch = jest.fn(async (req: Request) => {
      seen.push(`${new URL(req.url).pathname} ${req.headers.get('Authorization') ?? '-'}`);
      return req.url.endsWith('/auth/refresh') ? refreshed(1) : json(200, {});
    });
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.restore(async () => false);

    await session.fetch(new Request(`${API}/auth/me`));

    expect(seen).toEqual(['/api/v1/auth/refresh -', '/api/v1/auth/me Bearer access-1']);
  });

  it('does not persist anything when sign-in returns no refresh token', async () => {
    const store = memoryStore();
    const session = new SessionManager(API, jest.fn(), store, 'token');
    await session.signIn({ access_token: 'limited', refresh_token: null, device_id: 'd' });
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe('secure storage refuses a renewed token (check-clients26 F-8)', () => {
  /** Each token works once; the newest access token is the one the API takes. */
  function server() {
    let n = 0;
    const spent: string[] = [];
    const baseFetch = jest.fn(async (req: Request) => {
      if (req.url.endsWith('/auth/refresh')) {
        spent.push((await req.json()).refresh_token);
        return refreshed((n += 1));
      }
      return req.headers.get('Authorization') === `Bearer access-${n}` && n > 0 ? json(200, { ok: true }) : json(401, { code: 'UNAUTHENTICATED' });
    });
    return { baseFetch, spent, expire: () => (n += 1) };
  }

  it.each(['removed', 'not removable either'])('the request goes on with the new token, the used-up one is %s, and the next renewal saves again', async (how) => {
    const store = memoryStore();
    const { baseFetch, spent, expire } = server();
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'device-1' });
    store.save.mockRejectedValueOnce(new Error('storage full'));
    if (how !== 'removed') store.clear.mockRejectedValueOnce(new Error('storage locked'));

    await expect(session.fetch(new Request(`${API}/auth/me`))).resolves.toHaveProperty('status', 200);
    expect(session.getState().status).toBe('signedIn');
    expect(store.clear).toHaveBeenCalledTimes(1);
    if (how === 'removed') expect(store.current).toBeNull();

    expire();
    await expect(session.fetch(new Request(`${API}/auth/me`))).resolves.toHaveProperty('status', 200);
    // The token kept in memory was sent, never the used-up one, and its successor is stored.
    expect(spent).toEqual(['refresh-0', 'refresh-1']);
    expect(store.current).toEqual({ refreshToken: 'refresh-3', deviceId: 'device-1' });
  });

  it('refused after somebody else signed in: their stored token is left alone', async () => {
    const store = memoryStore();
    const { baseFetch } = server();
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'device-1' });
    let refuse!: (error: Error) => void;
    store.save.mockImplementationOnce(() => new Promise<undefined>((_resolve, reject) => (refuse = reject)));

    const anas = session.fetch(new Request(`${API}/auth/me`));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await session.signIn({ access_token: 'bens', refresh_token: 'bens-refresh', device_id: 'device-2' });
    refuse(new Error('storage full'));

    await expect(anas).resolves.toHaveProperty('status', 401);
    expect(store.current).toEqual({ refreshToken: 'bens-refresh', deviceId: 'device-2' });
  });
});

describe('SessionManager (web cookie mode)', () => {
  it('passes requests through without tokens and never touches storage', async () => {
    const store = memoryStore();
    const baseFetch = jest.fn(async () => json(200, {}));
    const session = new SessionManager(API, baseFetch, store, 'cookie');
    await session.restore(async () => true);
    await session.signIn(null);

    await session.fetch(new Request(`${API}/auth/me`));

    expect(session.getState().status).toBe('signedIn');
    const sent = (baseFetch.mock.calls[0] as unknown as [Request])[0];
    expect(sent.headers.get('Authorization')).toBeNull();
    expect(store.load).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe('sign-out detail', () => {
  it('carries a detail such as the deletion date with the reason', async () => {
    const session = new SessionManager(API, jest.fn(), memoryStore(), 'token');
    await session.signOut('deletionRequested', '2026-12-18T03:00:00Z');
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'deletionRequested', signOutDetail: '2026-12-18T03:00:00Z' });
  });
});

describe('SessionManager request cancellation (search, increment 3.6)', () => {
  it('keeps the abort signal through the bearer token and the 401 retry', async () => {
    const seen: Request[] = [];
    const baseFetch = jest.fn(async (req: Request) => {
      seen.push(req);
      if (req.url.endsWith('/auth/refresh')) return refreshed(1);
      return req.headers.get('Authorization') === 'Bearer access-1' ? json(200, { ok: true }) : json(401, { code: 'UNAUTHENTICATED' });
    });
    const session = new SessionManager(API, baseFetch, memoryStore(), 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'device-1' });
    const controller = new AbortController();

    await session.fetch(new Request(`${API}/search/doctors?q=pedia`, { signal: controller.signal }));
    controller.abort();

    const searches = seen.filter((r) => r.url.includes('/search/doctors'));
    expect(searches).toHaveLength(2); // first try, then the retry with the new token
    for (const r of searches) expect(r.signal.aborted).toBe(true);
  });
});


describe('SessionManager (web cookie mode) start-up check', () => {
  const manager = () => new SessionManager(API, jest.fn(), memoryStore(), 'cookie');

  it.each([[true, 'signedIn'], [false, 'signedOut']] as const)('an answer of %s is %s', async (answer, status) => {
    const session = manager();
    await session.restore(async () => answer);
    expect(session.getState().status).toBe(status);
  });

  it('a check without an answer is unavailable, not signed out, and can be repeated', async () => {
    const session = manager();
    await session.restore(async () => Promise.reject(new TypeError('offline')));
    expect(session.getState().status).toBe('unavailable');
    await session.restore(async () => true);
    expect(session.getState().status).toBe('signedIn');
  });

  it('drops a late answer after "Sign in instead"', async () => {
    const session = manager();
    let answer!: (signedIn: boolean) => void;
    const check = session.restore(() => new Promise<boolean>((resolve) => (answer = resolve)));
    await session.signOut('unverified');
    answer(true);
    await check;
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'unverified' });
  });
});

describe('SessionManager phone sign-out (review-6m5 m-2)', () => {
  const signedIn = async (baseFetch: (req: Request) => Promise<Response>) => {
    const store = memoryStore();
    const session = new SessionManager(API, baseFetch, store, 'token');
    await session.signIn({ access_token: 'a', refresh_token: 'r', device_id: 'd' });
    return { session, store };
  };

  it('has no tokens and shows signed out while the server does not answer', async () => {
    const sent: Request[] = [];
    let answer!: (response: Response) => void;
    const { session, store } = await signedIn((req) => (sent.push(req), new Promise<Response>((resolve) => (answer = resolve))));

    const done = session.signOutAndRevoke(new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
    expect(store.current).toBeNull();
    await expect(session.currentAccessToken()).resolves.toBeNull();
    expect(sent[0].url).toBe(`${API}/auth/logout`);
    expect(sent[0].headers.get('Authorization')).toBe('Bearer a');
    answer(json(200, { success: true }));
    await done;
    expect(sent).toHaveLength(1);
  });

  it('renews an expired access token once to end the server session, storing nothing', async () => {
    const sent: string[] = [];
    const { session, store } = await signedIn(async (req) => {
      sent.push(`${new URL(req.url).pathname.split('/auth/')[1]} ${req.headers.get('Authorization') ?? '-'}`);
      if (req.url.endsWith('/auth/refresh')) return refreshed(1);
      return req.headers.get('Authorization') === 'Bearer a' ? json(401, {}) : json(200, {});
    });
    await session.signOutAndRevoke(new AbortController().signal);
    expect(sent).toEqual(['logout Bearer a', 'refresh -', 'logout Bearer access-1']);
    expect(store.current).toBeNull();
  });

  it('does not fail when there is no network', async () => {
    const { session, store } = await signedIn(async () => Promise.reject(new TypeError('offline')));
    await expect(session.signOutAndRevoke(new AbortController().signal)).resolves.toBeUndefined();
    expect(store.current).toBeNull();
  });
});

describe('a phone sign-out that could not be completed is said (review-6m5b s-1, s-2, m-4)', () => {
  const signedIn = async (handler: (path: string, req: Request) => Promise<Response>, store = memoryStore()) => {
    const calls: { path: string; token: string | null }[] = [];
    const session = new SessionManager(API, (req) => {
      const path = new URL(req.url).pathname.replace('/api/v1', '');
      calls.push({ path, token: req.headers.get('Authorization') });
      return handler(path, req);
    }, store, 'token');
    await session.signIn({ access_token: 'access-0', refresh_token: 'refresh-0', device_id: 'd' });
    return { session, calls, store };
  };
  const out = (session: SessionManager) => session.signOutAndRevoke(new AbortController().signal);

  it.each([
    ['429', async () => json(429, {})],
    ['a server error', async () => json(503, {})],
    ['no answer', async () => Promise.reject(new TypeError('Network request failed'))],
  ])('%s on logout: signed out here, not confirmed by the server', async (_name, handler) => {
    const { session, store } = await signedIn(handler);
    await out(session);
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'unconfirmed' });
    expect(store.current).toBeNull();
  });

  it('a confirmed logout says nothing more', async () => {
    const { session } = await signedIn(async () => json(200, {}));
    await out(session);
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
  });

  it.each([
    [200, 'tokenKept'],
    [500, 'tokenKeptUnconfirmed'],
  ] as const)('a token that cannot be deleted still signs out and sends the logout (%i)', async (status, reason) => {
    const store = memoryStore();
    store.clear.mockRejectedValue(new Error('keystore'));
    const { session, calls } = await signedIn(async () => json(status, {}), store);
    await out(session);
    expect(calls).toEqual([{ path: '/auth/logout', token: 'Bearer access-0' }]);
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: reason });
  });

  it('a session found over does not hang or throw when the token cannot be deleted', async () => {
    const store = memoryStore();
    store.clear.mockRejectedValue(new Error('keystore'));
    const { session } = await signedIn(async () => json(200, {}), store);
    await expect(session.signOut(null)).resolves.toBe(false);
    expect(session.getState().status).toBe('signedOut');
  });

  it('waits for a renewal on its way and logs out with its token; the refresh token is sent once', async () => {
    let answer!: (r: Response) => void;
    const { session, calls, store } = await signedIn((path) => (path === '/auth/refresh' ? new Promise((done) => (answer = done)) : Promise.resolve(json(200, {}))));
    const renewal = session.refresh();
    const leaving = out(session);
    await Promise.resolve();
    expect(session.getState().status).toBe('signedOut');
    answer(refreshed(1));
    await Promise.all([renewal, leaving]);
    expect(calls).toEqual([{ path: '/auth/refresh', token: null }, { path: '/auth/logout', token: 'Bearer access-1' }]);
    expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
    expect(store.current).toBeNull();
  });

  it('a renewal that does not answer in time is not repeated, and the sign-out is not confirmed', async () => {
    const { session, calls } = await signedIn((path) => (path === '/auth/refresh' ? new Promise(() => undefined) : Promise.resolve(json(401, {}))));
    void session.refresh();
    const controller = new AbortController();
    const leaving = session.signOutAndRevoke(controller.signal);
    setTimeout(() => controller.abort(), 10);
    await leaving;
    expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
    expect(session.getState().signOutReason).toBe('unconfirmed');
  });
});

it('a web session the server refuses (403) is marked, so trying again is not the only way out (review-6m5b m-5)', async () => {
  const session = new SessionManager(API, jest.fn(), memoryStore(), 'cookie');
  await session.restore(async () => Promise.reject(Object.assign(new Error('no'), { status: 403 })));
  expect(session.getState()).toEqual({ status: 'unavailable', signOutReason: null, refused: true });
});

// The rules and their order cases: features/session/__tests__/doubt.test.tsx.
describe('SessionManager (web cookie mode): a 401 on any request is announced, not obeyed', () => {
  const signedIn = async (status: number) => {
    const session = new SessionManager(API, jest.fn(async () => json(status, {})), memoryStore(), 'cookie');
    await session.signIn(null);
    const asked = jest.fn();
    session.onDoubt(asked);
    return { session, asked };
  };

  it.each([[401, 1], [403, 0]])('a read answered %i asks %i time(s) and signs nobody out', async (status, times) => {
    const { session, asked } = await signedIn(status);
    await session.fetch(new Request(`${API}/walk-ins/mine`));
    expect(asked).toHaveBeenCalledTimes(times);
    expect(session.getState().status).toBe('signedIn');
  });
});

it('a phone does not send a request again with the next person’s token (review-7m4b n-4)', async () => {
  const sent: (string | null)[] = [];
  const ended: (string | null)[] = [];
  let answer!: (r: Response) => void;
  const session = new SessionManager(API, (req) => {
    // The replaced session is ended on the server, with its own token.
    if (req.url.endsWith('/auth/logout')) return Promise.resolve(ended.push(req.headers.get('Authorization'))).then(() => json(200, {}));
    sent.push(req.headers.get('Authorization'));
    return new Promise<Response>((resolve) => (answer = resolve));
  }, memoryStore(), 'token');
  await session.signIn({ access_token: 'first', refresh_token: 'r1', device_id: 'd' });
  const pending = session.fetch(new Request(`${API}/walk-ins/mine`));
  await Promise.resolve();
  await session.signIn({ access_token: 'second', refresh_token: 'r2', device_id: 'd' });
  answer(json(401, {}));
  await expect(pending).resolves.toMatchObject({ status: 401 });
  expect(sent).toEqual(['Bearer first']);
  expect(ended).toEqual(['Bearer first']);
});

describe('nothing answered or waiting under an earlier sign-in gets through, on phones (review-6m7 M-1, m-1)', () => {
  const tokens = (n: string) => ({ access_token: n, refresh_token: `r-${n}`, device_id: 'd' });

  it('a late success after the next person signed in is thrown away', async () => {
    let answer!: (r: Response) => void;
    const session = new SessionManager(API, () => new Promise<Response>((resolve) => (answer = resolve)), memoryStore(), 'token');
    await session.signIn(tokens('first'));
    const pending = session.fetch(new Request(`${API}/patients/me`, { method: 'PATCH' }));
    const failed = expect(pending).rejects.toMatchObject({ status: 401, code: 'SIGN_IN_CHANGED' });
    await session.signOut('user');
    await session.signIn(tokens('second'));
    answer(json(200, {}));
    await failed;
  });

  it('a request waiting for a token renewal is never sent with the next person’s token', async () => {
    const sent: string[] = [];
    let renewal!: (r: Response) => void;
    const session = new SessionManager(API, (req) => {
      sent.push(`${new URL(req.url).pathname} ${req.headers.get('Authorization') ?? '-'}`);
      return new Promise<Response>((resolve) => (renewal = resolve));
    }, memoryStore(), 'token');
    await session.signIn({ access_token: null, refresh_token: 'r1', device_id: 'd' });
    const pending = session.fetch(new Request(`${API}/patients/me`, { method: 'PATCH' }));
    const failed = expect(pending).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });
    await session.signOut('user');
    await session.signIn(tokens('second'));
    renewal(json(503, {}));
    await failed;
    expect(sent).toEqual(['/api/v1/auth/refresh -']);
  });
});
