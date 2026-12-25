import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { axeViolations, mockApi, ok as answer } from './helpers';
import { anAccount, type Data, type SignedIn } from '../testing/contract';

/**
 * Two sign-ins on their way at once (verify-phone20 V-1): the most recent press wins. The older request is aborted, so
 * its cookie never reaches the browser and nothing of it shows, whenever the server answers. Synthetic data only.
 * The mock's `who` is the browser's cookie: an aborted request sets none.
 */
const account = (who: string) => anAccount({ id: `id-${who}`, email: `${who.toLowerCase()}@example.test`, profile: { first_name: who, middle_name: null, last_name: 'Cruz' } });
const ok = <T = never,>(data: NoInfer<T>) => answer<T>(data, 200, { next_cursor: null, unread_count: 0 });
const signedIn = (who: string) => ok<SignedIn>({ user: account(who), device_id: 'd', mfa: { setup_required: false, setup_url: null } });

/**
 * `late`: which request of "Late" is held back until `release`. `first: 'held'` also holds "First" until `releaseFirst`,
 * `'refused'` answers it 422. `aborted` lists the sign-in requests the app gave up.
 */
async function server(page: Page, late: 'password' | 'code', first: 'in' | 'held' | 'refused' = 'in') {
  await mockApi(page, { signedIn: false });
  const state = { who: null as string | null, writes: [] as string[], aborted: [] as Request[], release: () => {}, releaseFirst: () => {} };
  const held = new Promise<void>((resolve) => (state.release = resolve));
  const heldFirst = new Promise<void>((resolve) => (state.releaseFirst = resolve));
  page.on('requestfailed', (request) => {
    if (/\/auth\/(login|mfa\/verify)$/.test(request.url())) state.aborted.push(request);
  });
  /** The held answer of "Late". Nothing of an aborted request reaches the browser. */
  const answerLate = async (route: Route) => {
    await held;
    if (state.aborted.includes(route.request())) return;
    state.who = 'Late';
    await route.fulfill(signedIn('Late'));
  };
  await page.route('**/api/v1/auth/me', (route) => (state.who ? route.fulfill(ok<Data<'/auth/me'>>(account(state.who))) : route.fallback()));
  await page.route('**/api/v1/auth/login', async (route) => {
    if (String(route.request().postDataJSON().identifier).startsWith('late')) {
      return late === 'code' ? route.fulfill(ok<Data<'/auth/login', 'post'>>({ mfa_required: true, mfa_challenge_id: 'c1', mfa_challenge_expires_at: '2027-01-01T00:00:00Z' })) : answerLate(route);
    }
    if (first === 'refused') return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'VALIDATION_FAILED', message: 'Those details do not match our records.', errors: {} }) });
    if (first === 'held') await heldFirst;
    state.who = 'First';
    return route.fulfill(signedIn('First'));
  });
  await page.route('**/api/v1/auth/mfa/verify', answerLate);
  await page.route('**/api/v1/patients/me', (route) => {
    if (route.request().method() !== 'GET') state.writes.push(`${route.request().headers()['x-account-id']} ${route.request().postData()}`);
    return route.fulfill(ok<Data<'/patients/me'>>({ id: 'p', first_name: state.who!, middle_name: null, last_name: 'Cruz', date_of_birth: '1990-05-17', sex: null, preferred_language: 'en', emergency_contact: null, address: null }));
  });
  return state;
}

const shown = (page: Page, name: string | RegExp, role: 'button' | 'link' = 'button') => page.getByRole(role, { name, exact: typeof name === 'string' }).filter({ visible: true });

async function typeSignIn(page: Page, who: string) {
  await page.getByLabel('Email or mobile number').filter({ visible: true }).fill(`${who}@example.test`);
  await page.getByRole('textbox', { name: 'Password' }).filter({ visible: true }).fill('synthetic-pass-1');
  await shown(page, 'Sign in').click();
}

/** Presses Sign in for "Late" and, with the answer still out, leaves that screen for a new sign-in screen. */
async function lateLeaves(page: Page, how: 'password' | 'code') {
  await page.goto('/sign-in');
  await typeSignIn(page, 'late');
  if (how === 'code') {
    await page.getByLabel('Authentication code').fill('123456');
    await shown(page, 'Verify').click();
    await page.goBack();
  } else {
    await shown(page, /Create an account/, 'link').click();
    await expect(page.getByText(/Step 1 of 3/)).toBeVisible();
    await shown(page, /sign in/i, 'link').first().click();
    // Create account has a field with the same label: typed too early, the text goes to the screen that is leaving.
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  }
}

/** Opens "First"'s profile form. */
async function firstOpensTheirProfile(page: Page) {
  await expect(page.getByText('Hello, First')).toBeVisible();
  await page.getByRole('tab', { name: /Account/ }).click();
  await shown(page, 'Edit profile').click();
  await expect(page.getByLabel('First name')).toHaveValue('First');
}

/** The older answer changed nothing: First's form, what they typed, and their save are all still theirs. */
async function firstStays(page: Page, state: Awaited<ReturnType<typeof server>>) {
  await page.getByLabel('First name').fill('Typed by First');
  state.release();
  await expect(page.getByText(/Late/).filter({ visible: true })).toHaveCount(0);
  await expect(page.getByLabel('First name')).toHaveValue('Typed by First');
  expect(state.writes).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
  await shown(page, 'Save changes').click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatch(/^id-First .*Typed by First/);
  await expect(page.getByText(/Late/).filter({ visible: true })).toHaveCount(0);
}

for (const how of ['password', 'code'] as const) {
  const name = how === 'password' ? 'a password sign-in' : 'a two-step code';

  test(`${name} still out when another person signs in is aborted and changes nothing`, async ({ page }) => {
    const state = await server(page, how);
    await lateLeaves(page, how);
    await typeSignIn(page, 'first');
    await firstOpensTheirProfile(page);
    expect(state.aborted).toHaveLength(1);
    await firstStays(page, state);
  });

  test(`${name} that the server answers before the newer sign-in does is aborted and never shows`, async ({ page }) => {
    const state = await server(page, how, 'held');
    await lateLeaves(page, how);
    await typeSignIn(page, 'first');
    await expect.poll(() => state.aborted.length).toBe(1);
    state.release();
    await expect(shown(page, 'Sign in')).toBeVisible();
    await expect(page.getByText(/Late/).filter({ visible: true })).toHaveCount(0);
    state.releaseFirst();
    await firstOpensTheirProfile(page);
    await firstStays(page, state);
  });
}

test('an older sign-in stays dropped when the newer one is refused', async ({ page }) => {
  const state = await server(page, 'password', 'refused');
  await lateLeaves(page, 'password');
  await typeSignIn(page, 'first');
  await expect(page.getByText('Those details do not match our records.')).toBeVisible();
  state.release();
  await expect.poll(() => state.aborted.length).toBe(1);
  await expect(shown(page, 'Sign in')).toBeVisible();
  await expect(page.getByText(/Hello,/)).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
});

/**
 * Every byte of the older answer has arrived when the newer press happens, so no abort can stop it (verify-signin23 (f)):
 * the browser holds its cookie. The signed-in person is replaced, and nothing of theirs stays on screen or is saved.
 */
test('an older answer too late to abort replaces the signed-in person, and nothing of theirs stays', async ({ page }) => {
  // The page's own fetch holds "Late" and ignores the abort.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (input instanceof Request && input.url.endsWith('/auth/login')) {
        const body = await input.clone().text();
        if (body.includes('late@')) {
          await new Promise<void>((resolve) => Object.assign(window, { arrive: resolve }));
          return real(new Request(input.url, { method: 'POST', body, headers: input.headers, credentials: input.credentials }));
        }
      }
      return real(input, init);
    };
  });
  const state = await server(page, 'password');
  state.release();
  await lateLeaves(page, 'password');
  await typeSignIn(page, 'first');
  await firstOpensTheirProfile(page);
  await page.getByLabel('First name').fill('Typed by First');

  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive());

  await expect(page.getByText('Hello, Late')).toBeVisible();
  await expect(page.getByText(/First/).filter({ visible: true })).toHaveCount(0);
  await page.getByRole('tab', { name: /Account/ }).click();
  await shown(page, 'Edit profile').click();
  await expect(page.getByLabel('First name')).toHaveValue('Late');
  expect(state.writes).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
});

/** The server takes each sign-in's code once, so a second send would be refused and drop the good answer (N-2). */
test('Enter again while the code is being checked sends nothing more, and the person is signed in', async ({ page }) => {
  const state = await server(page, 'code');
  let sent = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/auth/mfa/verify') && request.method() === 'POST') sent += 1;
  });
  await page.goto('/sign-in');
  await typeSignIn(page, 'late');
  const code = page.getByLabel('Authentication code');
  await code.fill('123456');
  await code.press('Enter');
  await expect(shown(page, 'Verify')).toBeDisabled();
  await code.press('Enter');
  await page.waitForTimeout(500);
  state.release();

  await expect(page.getByText('Hello, Late')).toBeVisible();
  expect(sent).toBe(1);
});
