/** Rule 8 (review B-3): MFA_REQUIRED marks the session, so the signed-in layout can say why. */
import { SessionManager } from '../session';
import type { StoredSession } from '../tokenStore';

const API = 'https://api.test/api/v1';
const SETUP = 'https://console.example.test/mfa/setup';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const owed = () => json(401, { success: false, code: 'MFA_REQUIRED', message: 'Set up multi-factor authentication to continue.', errors: {} });
const refreshed = () => json(200, { data: { tokens: { access_token: 'limited', refresh_token: 'r1' }, device_id: 'd', mfa: { setup_required: true, setup_url: SETUP } } });
const store = { load: async (): Promise<StoredSession | null> => null, save: async () => undefined, clear: async () => undefined };

async function signedIn(baseFetch: (req: Request) => Promise<Response>, mode: 'token' | 'cookie' = 'token') {
  const session = new SessionManager(API, baseFetch, store, mode);
  await session.signIn(mode === 'token' ? { access_token: 'a0', refresh_token: 'r0', device_id: 'd' } : null);
  return session;
}

it('phone: MFA_REQUIRED keeps the session, is marked once with the setup address, and is cleared by signing out', async () => {
  const session = await signedIn(async (req) => (req.url.endsWith('/auth/refresh') ? refreshed() : owed()));
  const seen = jest.fn();
  session.subscribe(seen);

  const response = await session.fetch(new Request(`${API}/appointments`));
  await session.fetch(new Request(`${API}/notifications`));

  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  expect(session.getState()).toEqual({ status: 'signedIn', signOutReason: null, mfaOwed: { setupUrl: SETUP } });
  expect(seen).toHaveBeenCalledTimes(1);
  await session.signOut('user');
  expect(session.getState()).toEqual({ status: 'signedOut', signOutReason: 'user' });
});

it('phone: an expired token that a refresh cures marks nothing', async () => {
  const session = await signedIn(async (req) => {
    if (req.url.endsWith('/auth/refresh')) return refreshed();
    return req.headers.get('Authorization') === 'Bearer limited' ? json(200, {}) : json(401, { code: 'UNAUTHENTICATED' });
  });
  await session.fetch(new Request(`${API}/appointments`));
  expect(session.getState().mfaOwed).toBeUndefined();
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
