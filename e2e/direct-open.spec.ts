import { expect, test } from '@playwright/test';
import { axeViolations, mockApi, ok } from './helpers';
import type { Data } from '../testing/contract';

// A refreshed or deep-linked page has no history, so there is no back button: it must still name itself and lead home.
for (const { path, heading, signedIn, home } of [
  { path: '/devices', heading: 'Signed-in devices', signedIn: true, home: 'Hello, Ana' },
  { path: '/profile', heading: 'Your profile', signedIn: true, home: 'Hello, Ana' },
  { path: '/sign-in', heading: 'Welcome back', signedIn: false, home: 'MediConnect' },
  // These end with their own Home button, so their header adds none.
  { path: '/appointments', heading: 'My visits', signedIn: true, home: 'Hello, Ana' },
  { path: '/notifications', heading: 'Notifications', signedIn: true, home: 'Hello, Ana' },
  { path: '/clinic-invitations', heading: 'Clinic invitations', signedIn: true, home: 'Hello, Ana' },
]) {
  test(`${path} opened directly has a heading and a way home`, async ({ page }) => {
    await mockApi(page, { signedIn });
    // Both lists are empty; their paging differs (cursor for visits, pages for invitations), so one answer carries both.
    const empty = ok<Data<'/appointments'> & Data<'/me/clinic-invitations'>>([], 200, { page: 1, per_page: 25, total: 0, last_page: 1, next_cursor: null });
    await page.route(/\/api\/v1\/(appointments|me\/clinic-invitations)(\?.*)?$/, (route) => route.fulfill(empty));
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 45_000 });
    // One way home, not two.
    const link = page.getByRole('link', { name: 'Home', exact: true }).or(page.getByRole('button', { name: 'Home', exact: true }));
    await expect(link).toHaveCount(1);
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
