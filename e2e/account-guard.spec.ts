import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile } from './helpers';

/** X-Account-Id and 409 ACCOUNT_CHANGED, password change, and a deletion whose answer is lost. Synthetic data only. */
const json = (status: number, data: unknown, code = 'X', message = 'Nope.') => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(status < 300 ? { success: true, data, meta: {}, message: null } : { success: false, code, message, errors: {} }),
});

const ANA = '01a1ec01-0000-7000-8000-000000000001';

async function fillPasswords(page: Page) {
  await page.getByLabel('Current password', { exact: true }).fill('Correct-horse-42');
  await page.getByLabel('New password', { exact: true }).fill('Better-horse-43');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Better-horse-43');
  await page.getByRole('button', { name: 'Change password' }).click();
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('a save refused for another account: nothing saved, the typed form gone, not sent again', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      let changed = false;
      const writes: (string | undefined)[] = [];
      const checks: (string | undefined)[] = [];
      await page.route('**/api/v1/auth/me', (route) => {
        checks.push(route.request().headers()['x-account-id']);
        return changed ? route.fulfill(json(200, { id: '01a1ec01-0000-7000-8000-000000000002', email: 'other@example.test', roles: ['PATIENT'], profile: { first_name: 'Ben' } })) : route.fallback();
      });
      await page.route('**/api/v1/patients/me', (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        writes.push(route.request().headers()['x-account-id']);
        changed = true;
        return route.fulfill(json(409, null, 'ACCOUNT_CHANGED', 'A different account is now signed in here.'));
      });
      await page.goto('/profile');
      await expect(page.getByLabel('First name')).toHaveValue(patientProfile.first_name, { timeout: 45_000 });
      await page.getByLabel('First name').fill('Typed by Ana');
      const reloaded = page.waitForEvent('load');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await reloaded;
      await expect(page.getByLabel('First name')).toHaveValue(patientProfile.first_name, { timeout: 45_000 });
      expect(writes).toEqual([ANA]);
      // review-6m10 m-3: the new page says that the action did not happen.
      const said = 'Another account is now signed in here. Your last action was not carried out.';
      await expect(page.getByText(said)).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      expect((await page.getByRole('button', { name: 'Dismiss' }).boundingBox())?.height).toBeGreaterThanOrEqual(48);
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.getByText(said)).toHaveCount(0);
      // The session check never names an account (it would be refused and could not learn who is there). The reads
      // of the profile behind `GET /auth/me` do (review-6m10 n-1).
      expect(checks[0]).toBeUndefined();
    });

    test('change password: validates, succeeds, and says other devices were signed out', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto('/account');
      await page.getByRole('button', { name: 'Change password' }).click({ timeout: 45_000 });
      await expect(page.getByRole('heading', { name: 'Change password', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Change password' }).filter({ visible: true }).click();
      await expect(page.getByText('Enter your current password.')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      const box = await page.getByRole('button', { name: 'Change password' }).filter({ visible: true }).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);

      const request = page.waitForRequest((r) => r.url().endsWith('/api/v1/auth/change-password') && r.method() === 'POST');
      await fillPasswords(page);
      expect((await request).headers()['x-account-id']).toBe(ANA);
      await expect(page.getByText('Your password was changed. Your other devices were signed out.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('change password: a lost answer claims neither outcome', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/change-password', (route) => route.abort());
      await page.goto('/change-password');
      await expect(page.getByLabel('Current password', { exact: true })).toBeVisible({ timeout: 45_000 });
      await fillPasswords(page);
      await expect(page.getByText(/may or may not have changed/)).toBeVisible();
      await expect(page.getByLabel('Current password', { exact: true })).toHaveValue('');
      expect(await axeViolations(page)).toEqual([]);
    });

    test('a refused account on a covered tab can sign out of this browser', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      let refused = false;
      const sent: (string | undefined)[] = [];
      await page.route('**/api/v1/auth/me', (route) => (refused ? route.fulfill(json(403, null)) : route.fallback()));
      await page.route('**/api/v1/auth/logout', (route) => {
        sent.push(route.request().headers()['x-account-id']);
        return route.fulfill(json(200, null));
      });
      await page.goto('/account');
      await expect(page.getByRole('button', { name: 'Change password' })).toBeVisible({ timeout: 45_000 });
      refused = true;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page.getByText(/You are still signed in on this browser/)).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Sign out of this browser' }).click();
      await expect(page.getByText('You are signed out of this browser.')).toBeVisible();
      expect(sent).toEqual([undefined]);
    });

    test('a session that ends over an unanswered deletion never says "sign in again"', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      let ended = false;
      let asked = 0;
      await page.route('**/api/v1/auth/account/deletion-request', (route) => route.abort());
      await page.route('**/api/v1/auth/account/deletion-status', (route) => ((asked += 1), route.abort()));
      await page.route('**/api/v1/auth/me', (route) => (ended ? route.fulfill(json(401, null)) : route.fallback()));
      await page.goto('/delete-account');
      await page.getByRole('checkbox').click({ timeout: 45_000 });
      await page.getByLabel('Password', { exact: true }).fill('Correct-horse-42');
      await page.getByRole('button', { name: 'Delete my account' }).click();
      await expect(page.getByText(/we cannot say that your request was received/)).toBeVisible();
      ended = true;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page.getByText(/We could not confirm that your deletion request was received/)).toBeVisible();
      await expect(page.getByText(/Please sign in again/)).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      expect(asked).toBe(2);
    });

    test('a deletion whose answer is lost is asked about with the same receipt', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      const receipts: string[] = [];
      await page.route('**/api/v1/auth/account/deletion-request', (route) => {
        receipts.push((route.request().postDataJSON() as { receipt: string }).receipt);
        return route.abort();
      });
      await page.route('**/api/v1/auth/account/deletion-status', (route) => {
        receipts.push((route.request().postDataJSON() as { receipt: string }).receipt);
        return route.fulfill(json(200, { received: true, deletion_scheduled_for: '2026-12-18T03:00:00Z' }));
      });
      await page.goto('/delete-account');
      await page.getByRole('checkbox').click({ timeout: 45_000 });
      await page.getByLabel('Password', { exact: true }).fill('Correct-horse-42');
      await page.getByRole('button', { name: 'Delete my account' }).click();
      await expect(page.getByText(/scheduled for deletion on 18 December 2026/)).toBeVisible();
      expect(receipts).toHaveLength(2);
      expect(receipts[1]).toBe(receipts[0]);
    });
  });
}
