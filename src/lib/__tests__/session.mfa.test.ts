/** Rule 8 (review B-3): MFA_REQUIRED marks the session, so the signed-in layout can say why. */
import { SessionManager } from '../session';
import type { StoredSession } from '../tokenStore';

const API = 'https://api.test/api/v1';
const SETUP = 'https://console.example.test/mfa/setup';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const owed = () => json(401, { success: false, code: 'MFA_REQUIRED', message: 'Set up multi-factor authentication to continue.', errors: {} });
/** What the server really answers a renewal that limits the account: SessionIssuer gives a limited token no refresh token. */
const limited = (setupRequired = true) =>
  json(200, { data: { tokens: { access_token: 'limited', refresh_token: null }, device_id: 'd', mfa: { setup_required: setupRequired, setup_url: setupRequired ? SETUP : null } } });
const expired = () => json(401, { success: false, code: 'UNAUTHENTICATED', message: 'Unauthenticated.', errors: {} });
const ok = () => json(200, {});
const OWED = { status: 'signedIn', signOutReason: null, mfaOwed: { setupUrl: SETUP } };

function memoryStore(initial: StoredSession | null = null) {
  let value = initial;
  return {
    load: jest.fn(async () => value),
    save: jest.fn(async (s: StoredSession) => void (value = s)),
    clear: jest.fn(async () => void (value = null)),
    get value() {
      return value;
    },
  };
}
async function signedIn(baseFetch: (req: Request) => Promise<Response>, mode: 'token' | 'cookie' = 'token', using = memoryStore()) {
  const session = new SessionManager(API, baseFetch, using, mode);
  await session.signIn(mode === 'token' ? { access_token: 'a0', refresh_token: 'r0', device_id: 'd' } : null);
  return session;
}

/** The server after a clinic manager role was granted: the access token has run out, and the renewal is limited. */
function server(options: { renewal?: () => Response | Promise<Response> } = {}) {
  const calls: string[] = [];
  let dead = false;
  const fetch = async (req: Request) => {
    const path = req.url.slice(API.length);
    const bearer = req.headers.get('Authorization');
    calls.push(`${path} ${bearer ?? ''}`.trim());
    if (path === '/auth/refresh') return (options.renewal ?? limited)();
    if (bearer !== 'Bearer limited' || dead) return expired();
    return path === '/auth/logout' ? ok() : owed();
  };
  return { fetch, calls, renewals: () => calls.filter((c) => c.startsWith('/auth/refresh')).length, expire: () => void (dead = true) };
}

const get = (session: SessionManager) => session.fetch(new Request(`${API}/appointments`));

it('phone: a limited renewal keeps the session, forgets the refresh token and is marked with the setup address', async () => {
  const api = server();
  const kept = memoryStore();
  const session = await signedIn(api.fetch, 'token', kept);
  const seen = jest.fn();
  session.subscribe(seen);

  const response = await get(session);
  await get(session);

  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  expect(session.getState()).toEqual(OWED);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(kept.value).toBeNull();
  expect(api.renewals()).toBe(1);
});

it('phone: Sign out revokes with the limited token and sends no refresh token', async () => {
  const api = server();
  const session = await signedIn(api.fetch);
  await get(session);
  api.calls.length = 0;

  await session.signOutAndRevoke(new AbortController().signal);

  expect(api.calls).toEqual(['/auth/logout Bearer limited']);
  expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
});

it('phone: when the limited token runs out the session ends, once, with no renewal', async () => {
  const api = server();
  const session = await signedIn(api.fetch);
  await get(session);
  api.expire();

  await get(session);
  await get(session);

  expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'expired' });
  expect(api.renewals()).toBe(1);
});

it('phone: a late refusal of the old token does not end the limited session', async () => {
  const api = server();
  let release: (response: Response) => void = () => undefined;
  const session = await signedIn((req) => (req.url.endsWith('/walk-ins') ? new Promise<Response>((resolve) => (release = resolve)) : api.fetch(req)));
  const slow = session.fetch(new Request(`${API}/walk-ins`));
  await get(session);

  release(expired());
  await slow;

  expect(session.getState()).toEqual(OWED);
});

it('phone: after a restart the limited session is gone, and nothing is asked', async () => {
  const api = server();
  const kept = memoryStore();
  await get(await signedIn(api.fetch, 'token', kept));
  api.calls.length = 0;

  const restarted = new SessionManager(API, api.fetch, kept, 'token');
  await restarted.restore(async () => false);

  expect(restarted.getState()).toEqual({ status: 'signedOut', signOutReason: null });
  await expect(restarted.currentAccessToken()).resolves.toBeNull();
  expect(api.calls).toEqual([]);
});

it('phone: a token that could not be deleted still ends signed out after a restart, without a loop', async () => {
  let spent = false;
  const api = server({
    // The server treats a refresh token sent twice as theft.
    renewal: () => (spent ? expired() : ((spent = true), limited())),
  });
  const kept = memoryStore({ refreshToken: 'r0', deviceId: 'd' });
  kept.clear.mockRejectedValueOnce(new Error('keychain'));
  const first = new SessionManager(API, api.fetch, kept, 'token');
  await first.restore(async () => false);
  await get(first);
  expect(first.getState()).toEqual(OWED);

  const restarted = new SessionManager(API, api.fetch, kept, 'token');
  await restarted.restore(async () => false);
  await expect(get(restarted)).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });

  expect(restarted.getState()).toEqual({ status: 'signedOut', signOutReason: 'expired' });
  expect(kept.value).toBeNull();
  expect(api.renewals()).toBe(2);
});

it('phone: the realtime authorizer gets no token from a limited renewal', async () => {
  const api = server();
  const session = await signedIn(api.fetch, 'token', memoryStore({ refreshToken: 'r0', deviceId: 'd' }));
  const restored = new SessionManager(API, api.fetch, memoryStore({ refreshToken: 'r0', deviceId: 'd' }), 'token');
  await restored.restore(async () => false);

  await expect(restored.currentAccessToken()).resolves.toBeNull();
  expect(restored.getState()).toEqual(OWED);
  await get(session);
  await expect(session.currentAccessToken()).resolves.toBeNull();
});

it.each([
  ['a sign-out', async (session: SessionManager): Promise<void> => void (await session.signOut('user')), { status: 'signedOut', signOutReason: 'user' }],
  [
    'another sign-in',
    async (session: SessionManager): Promise<unknown> => session.signIn({ access_token: 'b0', refresh_token: 's0', device_id: 'e' }),
    { status: 'signedIn', signOutReason: null },
  ],
] as const)('phone: %s during the renewal drops the limited answer', async (_, act, state) => {
  let release: (response: Response) => void = () => undefined;
  const api = server({ renewal: () => new Promise<Response>((resolve) => (release = resolve)) });
  const session = await signedIn(api.fetch);
  const renewing = session.refresh();

  await act(session);
  release(limited());

  await expect(renewing).resolves.toBe(false);
  expect(session.getState()).toEqual(state);
});

it('phone: another sign-in while the stored token is being deleted is not marked', async () => {
  const kept = memoryStore();
  const session = await signedIn(server().fetch, 'token', kept);
  let release: () => void = () => undefined;
  kept.clear.mockImplementationOnce(() => new Promise<undefined>((resolve) => (release = () => resolve(undefined))));
  const renewing = session.refresh();
  while (!kept.clear.mock.calls.length) await new Promise((resolve) => setTimeout(resolve, 0));

  await session.signIn({ access_token: 'b0', refresh_token: 's0', device_id: 'e' });
  release();

  await expect(renewing).resolves.toBe(false);
  expect(session.getState()).toEqual({ status: 'signedIn', signOutReason: null });
  expect(kept.value).toEqual({ refreshToken: 's0', deviceId: 'e' });
});

it('phone: Sign out during the renewal revokes with the limited token it brings', async () => {
  let release: (response: Response) => void = () => undefined;
  const api = server({ renewal: () => new Promise<Response>((resolve) => (release = resolve)) });
  const session = await signedIn(api.fetch);
  const renewing = session.refresh();

  const out = session.signOutAndRevoke(new AbortController().signal);
  release(limited());
  await Promise.all([renewing, out]);

  expect(api.calls.filter((c) => !c.startsWith('/auth/refresh'))).toEqual(['/auth/logout Bearer limited']);
  expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
});

it('phone: a renewal with no refresh token and no setup required ends the session', async () => {
  const api = server({ renewal: () => limited(false) });
  const session = await signedIn(api.fetch);
  await get(session);
  expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'expired' });
});

it('the answer to a request of an earlier sign-in marks nothing', async () => {
  let release: (response: Response) => void = () => undefined;
  const session = await signedIn(() => new Promise<Response>((resolve) => (release = resolve)), 'cookie');
  const sent = session.fetch(new Request(`${API}/appointments`));
  await session.signOut('user');
  await session.signIn(null);
  release(owed());
  await sent;
  expect(session.getState().mfaOwed).toBeUndefined();
});

it('web: the mark is set as well; the session rules stay as they were', async () => {
  const session = await signedIn(async () => owed(), 'cookie');
  await session.fetch(new Request(`${API}/appointments`));
  expect(session.getState()).toMatchObject({ status: 'signedIn', mfaOwed: { setupUrl: null } });
});
