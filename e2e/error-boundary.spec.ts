import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

// A screen that throws while drawing (here: an answer of the wrong shape) shows the app's own message, never the error.
for (const scheme of ['light', 'dark'] as const) {
  test(`a broken screen says so without the error text (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page, { signedIn: true });
    await page.route('**/api/v1/auth/devices', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { length: 1 }, meta: {}, message: null }) }));
    await page.goto('/devices');
    await expect(page.getByRole('heading', { name: 'Something went wrong', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('alert')).toContainText('check whether it went through');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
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
