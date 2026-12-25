import { expect, test } from '@playwright/test';
import { axeViolations, mockApi } from './helpers';

// A refreshed or deep-linked page has no history, so there is no back button: it must still name itself and lead home.
for (const { path, heading, signedIn, home } of [
  { path: '/devices', heading: 'Signed-in devices', signedIn: true, home: 'Hello, Ana' },
  { path: '/profile', heading: 'Your profile', signedIn: true, home: 'Hello, Ana' },
  { path: '/sign-in', heading: 'Welcome back', signedIn: false, home: 'MediConnect' },
]) {
  test(`${path} opened directly has a heading and a way home`, async ({ page }) => {
    await mockApi(page, { signedIn });
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 45_000 });
    const link = page.getByRole('link', { name: 'Home', exact: true });
    await expect(link).toBeVisible();
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await axeViolations(page)).toEqual([]);
    await link.click();
    await expect(page.getByRole('heading', { name: home, exact: true }).first()).toBeVisible();
  });
}

test('a page reached from inside the app keeps the back button and has no Home link', async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /back$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0);
});
