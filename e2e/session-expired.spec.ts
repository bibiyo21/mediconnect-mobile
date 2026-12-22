import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Web build: a 401 on an ordinary read ends the session in that tab and in the others. Synthetic data only. */
const unauthenticated = { status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'UNAUTHENTICATED', message: 'Nope.', errors: {} }) };

for (const scheme of ['light', 'dark'] as const) {
  test(`a read answered 401 signs out this tab and the other one (${scheme})`, async ({ context, page }) => {
    await context.clearCookies();
    const other = await context.newPage();
    let over = false;
    // Session checks per tab once it is over: a loop between tabs would keep counting.
    const asked = new Map([[page, 0], [other, 0]]);
    for (const tab of [page, other]) {
      await tab.emulateMedia({ colorScheme: scheme });
      await mockApi(tab, { signedIn: true });
      await tab.route('**/api/v1/auth/me', (route) => {
        if (!over) return route.fallback();
        asked.set(tab, asked.get(tab)! + 1);
        return route.fulfill(unauthenticated);
      });
    }
    await other.goto('/account');
    await expect(other.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
    await page.goto('/account');
    await expect(page.getByRole('button', { name: 'HMO cards' })).toBeVisible({ timeout: 45_000 });

    over = true;
    await page.route('**/api/v1/patients/me/hmo-memberships**', (route) => route.fulfill(unauthenticated));
    await page.getByRole('button', { name: 'HMO cards' }).click();

    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(other.getByText('patient@example.test (verified)')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect([asked.get(page), asked.get(other)]).toEqual([1, 1]);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
  });
}

// review-7m4b M-1: the doctor's private read is refused after a public one was served.
for (const [ended, scheme] of [[true, 'light'], [false, 'dark']] as const) {
  test(`a private 401 after a public 200 is checked: ${ended ? 'the session ends' : 'still signed in, the page stays'} (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
    let refused = false;
    await page.route('**/api/v1/auth/me', (route) => (refused && ended ? route.fulfill(unauthenticated) : route.fallback()));
    let published!: () => void;
    const specialties = new Promise<void>((resolve) => (published = resolve));
    page.on('response', (response) => {
      if (response.url().endsWith('/api/v1/specialties')) published();
    });
    await page.route('**/api/v1/doctors/me', async (route) => {
      await specialties;
      refused = true;
      await route.fulfill(unauthenticated);
    });
    await page.goto('/doctor/edit');

    if (ended) {
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 45_000 });
    } else {
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('Checking your sign-in')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
    }
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
  });
}
