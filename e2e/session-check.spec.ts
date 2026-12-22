import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Web build (review-6m5 M-1 and m-1): a check without an answer is not "signed out". Synthetic data only. */
const json = (status: number, data: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 300 ? { success: true, data, meta: {}, message: null } : { success: false, code: 'X', message: 'Nope.', errors: {} }) });

const unanswered: Record<string, (route: Route) => unknown> = {
  'a server error': (route) => route.fulfill(json(500, null)),
  'no network': (route) => route.abort(),
  'no answer at all': () => undefined,
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const [name, failure] of Object.entries(unanswered)) {
      test(`a failed sign-out, then a reload with ${name}, does not claim signed out`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        let down = false;
        await page.route('**/api/v1/auth/logout', (route) => route.fulfill(json(500, null)));
        await page.route('**/api/v1/auth/me', (route) => (down ? failure(route) : route.fallback()));
        await page.goto('/account');
        await page.getByRole('button', { name: 'Sign out' }).click({ timeout: 45_000 });
        await expect(page.getByText(/could not confirm that you are signed out/)).toBeVisible();

        down = true;
        await page.reload();
        await expect(page.getByText('We could not check your sign-in. You may still be signed in.')).toBeVisible({ timeout: 45_000 });
        await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
        await expectNoHorizontalScroll(page);
        expect(await axeViolations(page)).toEqual([]);

        down = false;
        await page.getByRole('button', { name: 'Try again' }).click();
        await expect(page.getByText('patient@example.test (verified)')).toBeVisible();
      });
    }

    test('"Sign in instead" leads on, still saying the sign-in was not checked', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => route.fulfill(json(429, null)));
      await page.goto('/');
      await page.getByRole('link', { name: 'Sign in instead' }).click({ timeout: 45_000 });
      await expect(page.getByText(/You may still be signed in on this browser/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    const leaveUnchecked = async (page: Page, me: () => number | null) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => {
        const status = me();
        return status === null ? route.fallback() : route.fulfill(json(status, null));
      });
      await page.goto('/');
      await page.getByRole('link', { name: 'Sign in instead' }).click({ timeout: 45_000 });
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    };

    test('the sign-in form keeps the warning, says when the browser is still signed in, and can sign it out', async ({ page }) => {
      let status: number | null = 500;
      let logout = 500;
      await leaveUnchecked(page, () => status);
      await page.route('**/api/v1/auth/logout', (route) => route.fulfill(json(logout, null)));
      await expect(page.getByText(/You may still be signed in on this browser/).filter({ visible: true })).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      status = null;
      await showAgain(page);
      await expect(page.getByText('This browser is still signed in to an account.').filter({ visible: true })).toBeVisible();
      await expect(page.getByText('patient@example.test (verified)')).toHaveCount(0);

      const out = page.getByRole('button', { name: 'Sign out of this browser' }).filter({ visible: true });
      await out.click();
      await expect(page.getByText(/could not confirm that you are signed out/).filter({ visible: true })).toBeVisible();
      logout = 200;
      await out.click();
      await expect(page.getByText('You are signed out of this browser.').filter({ visible: true })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('going on to sign in after a refusal does not claim the server gave no answer', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => route.fulfill(json(403, null)));
      await page.goto('/');
      await page.getByRole('link', { name: 'Sign in instead' }).click({ timeout: 45_000 });
      await expect(page.getByText('This account cannot be used in the app right now. You may still be signed in on this browser.')).toBeVisible();
      await expect(page.getByText(/We could not check your sign-in/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Sign out of this browser' })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('a session the server refuses can be ended from the start-up screen', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => route.fulfill(json(403, null)));
      await page.route('**/api/v1/auth/logout', (route) => route.fulfill(json(200, null)));
      await page.goto('/');
      await expect(page.getByText(/This account cannot be used in the app right now/)).toBeVisible({ timeout: 45_000 });
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Sign out of this browser' }).click();
      await expect(page.getByText('You are signed out of this browser.')).toBeVisible();
    });

    const staff = async (page: Page, logout: () => number) => {
      await mockApi(page, { signedIn: false });
      await page.route('**/api/v1/auth/login', (route) => route.fulfill(json(200, { user: { id: 'u-staff' }, device_id: 'd1', mfa: { setup_required: true } })));
      await page.route('**/api/v1/auth/logout', (route) => route.fulfill(json(logout(), null)));
      await page.goto('/sign-in');
      await page.getByLabel('Email or mobile number', { exact: true }).fill('admin@example.test', { timeout: 45_000 });
      await page.getByLabel('Password', { exact: true }).fill('correct-horse-1');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    };

    test('a staff account without two-step verification: the limited session is ended first', async ({ page }) => {
      let posts = 0;
      await staff(page, () => (posts++, 200));
      await expect(page.getByText(/needs two-step verification set up/)).toBeVisible();
      expect(posts).toBe(1);
      await expect(page.getByRole('button', { name: 'Try signing out again' })).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
    });

    test('a staff account: an unconfirmed end of the session is said and can be retried', async ({ page }) => {
      let status = 500;
      await staff(page, () => status);
      await expect(page.getByText(/the session can stay open until it expires/)).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      status = 200;
      await page.getByRole('button', { name: 'Try signing out again' }).click();
      await expect(page.getByText(/the session can stay open/)).toHaveCount(0);
      await expect(page.getByText(/needs two-step verification set up/)).toBeVisible();
    });

    const showAgain = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));

    test('a session ended in another tab is noticed when this one is shown again', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      let ended = false;
      await page.route('**/api/v1/auth/me', (route) => (ended ? route.fulfill(json(401, null)) : route.fallback()));
      await page.goto('/account');
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      ended = true;
      await showAgain(page);
      await expect(page.getByText('Your session ended. Please sign in again.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('a sign-out in one tab clears the other at once', async ({ page, context }) => {
      const other = await context.newPage();
      for (const tab of [page, other]) {
        await mockApi(tab, { signedIn: true });
        await tab.route('**/api/v1/auth/logout', (route) => route.fulfill(json(200, null)));
        await tab.goto('/account');
        await expect(tab.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      }
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(other.getByText('patient@example.test (verified)')).toHaveCount(0);
      await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    });

    const second = { id: 'u2', email: 'second@example.test', email_verified: true, mobile_masked: null, roles: ['PATIENT'], profile: null };
    const patient = (tab: Page) => tab.getByText('patient@example.test (verified)');

    test('a session that ran out, noticed in one tab, covers the other even without an answer', async ({ page, context }) => {
      const other = await context.newPage();
      let ended = false;
      let down = false;
      await mockApi(page, { signedIn: true });
      await mockApi(other, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => (down ? route.fulfill(json(500, null)) : route.fallback()));
      await other.route('**/api/v1/auth/me', (route) => (ended ? route.fulfill(json(401, null)) : route.fallback()));
      for (const tab of [page, other]) {
        await tab.goto('/account');
        await expect(patient(tab)).toBeVisible({ timeout: 45_000 });
      }
      ended = down = true;
      await showAgain(other);
      await expect(other.getByText('Your session ended. Please sign in again.')).toBeVisible();
      await expect(page.getByText('We could not check your sign-in. You may still be signed in.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out' }).click({ trial: true, timeout: 1000 })).rejects.toThrow(/intercepts pointer events/);
      // A later check without an answer keeps the cover.
      await showAgain(page);
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("another person's sign-in in one window reaches the other, which is never hidden", async ({ page, context }) => {
      const other = await context.newPage();
      let answer: 'first' | 'down' | 'second' = 'first';
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/me', (route) => (answer === 'first' ? route.fallback() : route.fulfill(answer === 'down' ? json(500, null) : json(200, second))));
      await page.goto('/account');
      await expect(patient(page)).toBeVisible({ timeout: 45_000 });

      await mockApi(other, { signedIn: false });
      await other.route('**/api/v1/auth/login', (route) => route.fulfill(json(200, { user: second, device_id: 'd2', mfa: { setup_required: false } })));
      await other.goto('/sign-in');
      await other.getByLabel('Email or mobile number', { exact: true }).fill('second@example.test', { timeout: 45_000 });
      await other.getByLabel('Password', { exact: true }).fill('correct-horse-1');
      // Opening the second window made the first ask who is signed in: still the same person.
      await expect(patient(page)).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      answer = 'down';
      await other.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByText('We could not check your sign-in. You may still be signed in.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);

      answer = 'second';
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('second@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      await expect(patient(page)).toHaveCount(0);
    });

    test('without BroadcastChannel, a tab shown again is covered until the server answers', async ({ page }) => {
      await page.addInitScript(() => delete (window as { BroadcastChannel?: unknown }).BroadcastChannel);
      await mockApi(page, { signedIn: true });
      let down = false;
      await page.route('**/api/v1/auth/me', (route) => (down ? route.fulfill(json(500, null)) : route.fallback()));
      await page.goto('/account');
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      down = true;
      await showAgain(page);
      await expect(page.getByText('We could not check your sign-in. You may still be signed in.')).toBeVisible();
      // Covered: the page behind takes no input.
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out' }).click({ trial: true, timeout: 1000 })).rejects.toThrow(/intercepts pointer events/);
      expect(await axeViolations(page)).toEqual([]);
      down = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible();
    });

    test('another account in this browser replaces everything the tab held', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      let other = false;
      await page.route('**/api/v1/auth/me', (route) => (other ? route.fulfill(json(200, { id: 'u2', email: 'second@example.test', email_verified: true, mobile_masked: null, roles: ['PATIENT'], profile: null })) : route.fallback()));
      await page.goto('/account');
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      other = true;
      await showAgain(page);
      await expect(page.getByText('second@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('patient@example.test (verified)')).toHaveCount(0);
    });
  });
}
