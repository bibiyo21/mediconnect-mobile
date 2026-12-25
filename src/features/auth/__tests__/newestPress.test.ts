/**
 * The most recent press wins, through the app's own calls and the real session (phones). An older attempt stores no
 * token, and the session its answer opened is ended with that answer's own token. Synthetic data only.
 */
import { completeMfa, register, signIn, type SignInResult } from '../api';
import { session } from '@/lib/api';
import { tokenStore } from '@/lib/tokenStore';

const realFetch = globalThis.fetch;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (data: unknown) => json(200, { success: true, data });
const answer = (who: string, extra: object = {}) =>
  ok({ user: { id: who }, device_id: `${who}-device`, tokens: { access_token: `${who}-access`, refresh_token: `${who}-refresh` }, mfa: { setup_required: false, setup_url: null }, ...extra });
const registration = (who: string) => ({ contact: `${who}@example.test`, verificationToken: 't', first_name: who, last_name: 'Cruz', date_of_birth: '1990-05-17', password: 'synthetic-pass-1', password_confirmation: 'synthetic-pass-1' });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Every sign-in request waits for `release(who)`. `ended` holds the token of each sign-out sent. */
let held: Map<string, (response?: Response) => void>;
let ended: (string | null)[];
let logout: () => Promise<Response>;
let saved: jest.SpyInstance;

beforeEach(async () => {
  held = new Map();
  ended = [];
  logout = async () => ok(null);
  saved = jest.spyOn(tokenStore, 'save');
  globalThis.fetch = (async (input: Request) => {
    const path = new URL(input.url).pathname;
    if (path.endsWith('/auth/logout')) {
      ended.push(input.headers.get('Authorization'));
      return logout();
    }
    const body = await input.clone().json();
    const who = String(body.identifier ?? body.first_name ?? body.mfa_challenge_id);
    return new Promise<Response>((resolve) => held.set(who, (response = answer(who)) => resolve(response)));
  }) as typeof fetch;
});
afterEach(async () => {
  await session.signOut('user');
  saved.mockRestore();
  globalThis.fetch = realFetch;
});

async function release(who: string, response?: Response) {
  await settle();
  held.get(who)!(response);
  await settle();
}

const stored = () => saved.mock.calls.map(([tokens]) => tokens.refreshToken);

async function onlyFirstIsIn(late: Promise<SignInResult>) {
  await expect(late).resolves.toEqual({ kind: 'dropped' });
  expect(stored()).toEqual(['first-refresh']);
  expect(await session.currentAccessToken()).toBe('first-access');
  expect(session.account).toBe('first');
  // The older answer's own token, never the signed-in person's.
  expect(ended).toEqual(['Bearer late-access']);
}

const older: [string, () => Promise<SignInResult>][] = [
  ['password', () => signIn('late', 'x')],
  ['two-step code', () => completeMfa('late', '123456')],
  ['registration', () => register(registration('late'))],
];

describe.each(older)('an older %s', (_, press) => {
  it('that answers after the newer one', async () => {
    const late = press();
    await settle();
    const first = signIn('first', 'x');
    await release('first');
    await release('late');
    await first;
    await onlyFirstIsIn(late);
  });

  it('that answers before the newer one', async () => {
    const late = press();
    await settle();
    const first = signIn('first', 'x');
    await release('late');
    expect(session.getState().status).toBe('signedOut');
    await release('first');
    await first;
    await onlyFirstIsIn(late);
  });
});

it('stays dropped when the newer one is refused', async () => {
  const late = signIn('late', 'x');
  await settle();
  const first = signIn('first', 'x');
  first.catch(() => undefined);
  await release('first', json(422, { success: false, code: 'VALIDATION_FAILED', message: 'no' }));
  await release('late');
  await expect(first).rejects.toMatchObject({ status: 422 });
  await expect(late).resolves.toEqual({ kind: 'dropped' });
  expect(session.getState().status).toBe('signedOut');
  expect(stored()).toEqual([]);
  expect(ended).toEqual(['Bearer late-access']);
});

it.each([
  ['a two-step challenge', () => ok({ mfa_required: true, mfa_challenge_id: 'c1' })],
  ['a refusal', () => json(422, { success: false, code: 'VALIDATION_FAILED', message: 'no' })],
])('an older answer that is %s says nothing', async (_, response) => {
  const late = signIn('late', 'x');
  await settle();
  const first = signIn('first', 'x');
  await release('late', response());
  await release('first');
  await first;
  await expect(late).resolves.toEqual({ kind: 'dropped' });
  expect(ended).toEqual([]);
});

it('an older two-step setup answer ends its limited session, also while somebody else is in', async () => {
  const late = signIn('late', 'x');
  await settle();
  const first = signIn('first', 'x');
  await release('first');
  await first;
  await release('late', answer('late', { tokens: { access_token: 'late-access', refresh_token: null }, mfa: { setup_required: true, setup_url: null } }));
  await onlyFirstIsIn(late);
});

it('a press while the older answer is being stored: it is not kept', async () => {
  let free!: () => void;
  saved.mockImplementationOnce(() => new Promise<undefined>((resolve) => (free = () => resolve(undefined))));
  const cleared = jest.spyOn(tokenStore, 'clear');
  const late = signIn('late', 'x');
  await release('late');
  const first = signIn('first', 'x');
  first.catch(() => undefined);
  free();
  await expect(late).resolves.toEqual({ kind: 'dropped' });
  expect(cleared).toHaveBeenCalled();
  expect(session.getState().status).toBe('signedOut');
  expect(ended).toEqual(['Bearer late-access']);
  await release('first');
  await first;
  expect(await session.currentAccessToken()).toBe('first-access');
  cleared.mockRestore();
});

it.each([
  ['fails', () => Promise.reject(new TypeError('offline'))],
  ['never answers', () => new Promise<Response>(() => undefined)],
])('an ending that %s holds nothing up', async (_, ending) => {
  logout = ending;
  const late = signIn('late', 'x');
  await settle();
  const first = signIn('first', 'x');
  await release('late');
  await release('first');
  await expect(first).resolves.toMatchObject({ kind: 'signedIn' });
  await expect(late).resolves.toEqual({ kind: 'dropped' });
});
