import { expect, test, type Page } from '@playwright/test';
import { axeViolations, mockApi } from './helpers';

/**
 * Two sign-ins on their way at once (verify-phone20 V-1): the answer of the first arrives after somebody else is in.
 * The browser then holds the later answer's session, so the app must drop everything of the earlier one. Synthetic data only.
 */
const account = (who: string) => ({
  id: `id-${who}`, email: `${who.toLowerCase()}@example.test`, mobile_masked: null, email_verified: true, mobile_verified: false,
  status: 'ACTIVE', locale: 'en', roles: ['PATIENT'], profile: { first_name: who, middle_name: null, last_name: 'Cruz' },
});
const ok = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, meta: { next_cursor: null, unread_count: 0 }, message: null }) });
const signedIn = (who: string) => ok({ user: account(who), device_id: 'd', mfa: { setup_required: false, setup_url: null } });

/** `late`: which request of "Late" is held back until `release`. The server follows whichever answered last. */
async function server(page: Page, late: 'password' | 'code') {
  await mockApi(page, { signedIn: false });
  const state = { who: null as string | null, writes: [] as string[], release: () => {} };
  const held = new Promise<void>((resolve) => (state.release = resolve));
  await page.route('**/api/v1/auth/me', (route) => (state.who ? route.fulfill(ok(account(state.who))) : route.fallback()));
  await page.route('**/api/v1/auth/login', async (route) => {
    const who = String(route.request().postDataJSON().identifier).startsWith('late') ? 'Late' : 'First';
    if (who === 'Late' && late === 'code') return route.fulfill(ok({ mfa_required: true, mfa_challenge_id: 'c1' }));
    if (who === 'Late') await held;
    state.who = who;
    return route.fulfill(signedIn(who));
  });
  await page.route('**/api/v1/auth/mfa/verify', async (route) => {
    await held;
    state.who = 'Late';
    return route.fulfill(signedIn('Late'));
  });
  await page.route('**/api/v1/patients/me', (route) => {
    if (route.request().method() !== 'GET') state.writes.push(`${route.request().headers()['x-account-id']} ${route.request().postData()}`);
    return route.fulfill(ok({ id: 'p', first_name: state.who, middle_name: null, last_name: 'Cruz', date_of_birth: '1990-05-17', sex: null, preferred_language: 'en', emergency_contact: null, address: null }));
  });
  return state;
}

const shown = (page: Page, name: string | RegExp, role: 'button' | 'link' = 'button') => page.getByRole(role, { name, exact: typeof name === 'string' }).filter({ visible: true });

async function typeSignIn(page: Page, who: string) {
  await page.getByLabel('Email or mobile number').filter({ visible: true }).fill(`${who}@example.test`);
  await page.getByRole('textbox', { name: 'Password' }).filter({ visible: true }).fill('synthetic-pass-1');
  await shown(page, 'Sign in').click();
}

/** Signs in as "First" and opens their profile form. */
async function firstOpensTheirProfile(page: Page) {
  await typeSignIn(page, 'first');
  await expect(page.getByText('Hello, First')).toBeVisible();
  await page.getByRole('tab', { name: /Account/ }).click();
  await shown(page, 'Edit profile').click();
  await expect(page.getByLabel('First name')).toHaveValue('First');
}

async function lateAnswers(page: Page, state: Awaited<ReturnType<typeof server>>) {
  await page.getByLabel('First name').fill('Typed by First');
  const answered = page.waitForResponse((response) => /\/auth\/(login|mfa\/verify)$/.test(response.url()));
  state.release();
  await answered;
  // The browser's session is Late's now: the app shows Late from the start, and nothing First had open or typed.
  await expect(page.getByText('Hello, Late')).toBeVisible();
  await expect(page.getByLabel('First name')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
  await expect(page.getByText(/First/).filter({ visible: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
}

test('a password sign-in that answers after another person is in', async ({ page }) => {
  const state = await server(page, 'password');
  await page.goto('/sign-in');
  await typeSignIn(page, 'late');
  await shown(page, /Create an account/, 'link').click();
  await expect(page.getByText(/Step 1 of 3/)).toBeVisible();
  await shown(page, /sign in/i, 'link').first().click();
  await firstOpensTheirProfile(page);
  await lateAnswers(page, state);
});

test('a two-step code that answers after another person is in', async ({ page }) => {
  const state = await server(page, 'code');
  await page.goto('/sign-in');
  await typeSignIn(page, 'late');
  await page.getByLabel('Authentication code').fill('123456');
  await shown(page, 'Verify').click();
  await page.goBack();
  await firstOpensTheirProfile(page);
  await lateAnswers(page, state);
});
