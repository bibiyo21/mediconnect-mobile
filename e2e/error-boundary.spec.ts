import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import { anAccount, type Data } from '../testing/contract';

// A screen that throws while drawing (here: an answer of the wrong shape) shows the app's own message, never the error.
for (const scheme of ['light', 'dark'] as const) {
  test(`a broken screen says so without the error text (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page, { signedIn: true });
    // Deliberately not a device list: it is what breaks the screen.
  await page.route('**/api/v1/auth/devices', (route) => route.fulfill(answer<object>({ length: 1 })));
    await page.goto('/devices');
    await expect(page.getByRole('heading', { name: 'Something went wrong', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('alert')).toContainText('check whether it went through');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    // The screen took the place of the one in front: the tab says so, and the keyboard is on its heading.
    await expect(page).toHaveTitle('Something went wrong · MediConnect');
    await expect(page.locator(':focus')).toContainText('Something went wrong');
    // The screen itself (the development server adds its own error toast beside it; a shipped build has none).
    const screen = page.getByRole('heading', { name: 'Something went wrong', exact: true }).locator('..');
    await expect(screen).not.toContainText(/is not a function|TypeError/);
    // Close that toast, so the scan is of what a person gets.
    const toast = page.getByRole('button', { name: /is not a function/ });
    if (await toast.isVisible()) await toast.getByRole('button').click();
    await expect(toast).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await expectNoHorizontalScroll(page);
  });
}

/** review-sentry H1: Ana's screen breaks, Ben signs in from another tab, then "Try again". Synthetic data only. */
test('“Try again” after another account signed in shows and saves nothing of the earlier one', async ({ page }) => {
  const BEN = '01a1ec01-0000-7000-8000-000000000002';
  let who: 'Ana' | 'Ben' = 'Ana';
  let broken = true;
  const saved: { account: string | undefined; body: { first_name?: string } }[] = [];
  const ok = <T = never,>(data: NoInfer<T>) => answer<T>(data);
  await mockApi(page, { signedIn: true });
  await page.route('**/api/v1/auth/me', (route) => (who === 'Ben' ? route.fulfill(ok<Data<'/auth/me'>>(anAccount({ id: BEN, email: 'ben@example.test', profile: { first_name: 'Ben', middle_name: null, last_name: 'Reyes' } }))) : route.fallback()));
  await page.route('**/api/v1/patients/me', (route) => {
    if (route.request().method() === 'PATCH') saved.push({ account: route.request().headers()['x-account-id'], body: route.request().postDataJSON() });
    return route.fulfill(ok<Data<'/patients/me'>>({ ...patientProfile, first_name: who }));
  });
  await page.route('**/api/v1/auth/devices', (route) => (broken ? route.fulfill(ok<object>({ length: 1 })) : route.fallback()));

  // Ana reads her profile, goes on to another screen inside the app, and that one breaks.
  await page.goto('/profile');
  await expect(page.getByLabel('First name')).toHaveValue('Ana', { timeout: 45_000 });
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('tab', { name: /Account/ }).click();
  await page.getByRole('button', { name: 'Signed-in devices', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Something went wrong', exact: true })).toBeVisible();
  who = 'Ben';
  broken = false;

  await page.getByRole('button', { name: 'Try again', exact: true }).click();

  // The app starts again at the address the browser shows (still Home: the broken screen never got its own).
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/\bAna\b/).filter({ visible: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Hello, Ben', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /Account/ }).click();
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await expect(page.getByLabel('First name')).toHaveValue('Ben');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toMatchObject({ account: BEN, body: { first_name: 'Ben' } });
});
