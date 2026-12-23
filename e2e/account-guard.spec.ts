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
      // The check never names an account: it would be refused and could never learn who is there.
      expect(checks.every((c) => c === undefined)).toBe(true);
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
