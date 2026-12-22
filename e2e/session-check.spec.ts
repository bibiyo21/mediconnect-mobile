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
