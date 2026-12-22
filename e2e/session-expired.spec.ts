import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Web build: a 401 on an ordinary read ends the session in that tab and in the others. Synthetic data only. */
const unauthenticated = { status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'UNAUTHENTICATED', message: 'Nope.', errors: {} }) };

for (const scheme of ['light', 'dark'] as const) {
  test(`a read answered 401 signs out this tab and the other one (${scheme})`, async ({ context, page }) => {
    await context.clearCookies();
    const other = await context.newPage();
    let over = false;
    for (const tab of [page, other]) {
      await tab.emulateMedia({ colorScheme: scheme });
      await mockApi(tab, { signedIn: true });
      await tab.route('**/api/v1/auth/me', (route) => (over ? route.fulfill(unauthenticated) : route.fallback()));
    }
    await other.goto('/account');
    await expect(other.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'HMO cards' }).or(page.getByRole('button', { name: 'HMO cards' })).first()).toBeVisible({ timeout: 45_000 });

    over = true;
    await page.route('**/api/v1/hmo**', (route) => route.fulfill(unauthenticated));
    await page.getByRole('link', { name: 'HMO cards' }).or(page.getByRole('button', { name: 'HMO cards' })).first().click();

    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(other.getByText('patient@example.test (verified)')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
  });
}
