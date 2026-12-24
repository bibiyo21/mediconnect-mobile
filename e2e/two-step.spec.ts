import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/**
 * A signed-in account the server now asks to set up two-step sign-in (review B-3 and B-1). Synthetic data only.
 *
 * On the web, /auth/me has the same check as every other route, so a limited session is ended and the welcome
 * screen follows. The notice stays on phones only, where a token renewal limits the account; a browser cannot run
 * that, so the last test draws the notice with an /auth/me the server would not answer, for layout and axe only.
 */
const owed = { status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'MFA_REQUIRED', message: 'Set up multi-factor authentication to continue.', errors: {} }) };

const CASES = [
  { who: 'a patient on Home', doctor: null, path: '/', refused: '**/api/v1/walk-ins/queue' },
  { who: 'a doctor on My appointments', doctor: 'VERIFIED', path: '/doctor/appointments', refused: /\/api\/v1\/appointments(\?.*)?$/ },
] as const;

const signOutDone = { status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null, meta: {}, message: null }) };

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const { who, doctor, path, refused } of CASES) {
      test(`${who} is signed out once the server limits the session, and nothing loops`, async ({ page }) => {
        await mockApi(page, { signedIn: true, doctor });
        let asked = 0;
        let limited = false;
        await page.route(refused, (route) => {
          asked += 1;
          limited = true;
          return route.fulfill(owed);
        });
        await page.route('**/api/v1/auth/me', (route) => (limited ? route.fulfill(owed) : route.fallback()));
        await page.goto(path);

        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 45_000 });
        await expect(page.getByText(/needs two-step sign-in set up/)).toHaveCount(0);
        await expectNoHorizontalScroll(page);
        expect(await axeViolations(page)).toEqual([]);
        const before = asked;
        await page.waitForTimeout(2_000);
        expect(asked).toBe(before);
      });
    }

    test('the notice a phone shows says how to leave it and signs out (layout only)', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route(CASES[0].refused, (route) => route.fulfill(owed));
      await page.route('**/api/v1/auth/logout', (route) => route.fulfill(signOutDone));
      await page.goto(CASES[0].path);

      await expect(page.getByText(/needs two-step sign-in set up/)).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('When it is set up, sign out here and sign in again.')).toBeVisible();
      await expect(page.getByText('Set up multi-factor authentication to continue.')).toHaveCount(0);
      const out = page.getByRole('button', { name: 'Sign out' });
      expect((await out.boundingBox())?.height).toBeGreaterThanOrEqual(48);
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      await out.click();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    });
  });
}
