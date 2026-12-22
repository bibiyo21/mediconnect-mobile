import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Web build sign-out (review-6m4 M-1): only the server can end the cookie session. Synthetic data only. */
for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('an offline sign-out keeps the person signed in until the server answers', async ({ page, context }) => {
      await mockApi(page, { signedIn: true });
      let ended = false;
      let offline = false;
      let posts = 0;
      // Playwright's offline switch does not stop a mocked request, so the mock drops it as a dead network would.
      await page.route('**/api/v1/auth/logout', (route) => {
        posts++;
        if (offline) return route.abort();
        ended = true;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: null, meta: {}, message: null }) });
      });
      await page.route('**/api/v1/auth/me', (route) =>
        ended ? route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'UNAUTHENTICATED', message: 'Unauthenticated.', errors: {} }) }) : route.fallback(),
      );

      await page.goto('/account');
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      offline = true;
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText(/We could not confirm that you are signed out\./)).toBeInViewport();
      await expect(page.getByRole('button', { name: 'Try signing out again' })).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      offline = false;
      await context.setOffline(false);
      await page.reload();
      // Still the same session, and nothing was sent behind the person's back.
      await expect(page.getByText('patient@example.test (verified)')).toBeVisible({ timeout: 45_000 });
      expect(posts).toBe(1);

      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
      expect(posts).toBe(2);
      await page.reload();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 45_000 });
    });

    test('a sign-out that gets no answer stops waiting and offers a retry', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/api/v1/auth/logout', () => undefined);
      await page.goto('/account');
      await page.getByRole('button', { name: 'Sign out' }).click({ timeout: 45_000 });
      await expect(page.getByText(/We could not confirm that you are signed out\./)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Try signing out again' })).toBeEnabled();
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
