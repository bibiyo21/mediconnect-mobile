import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** A signed-in account the server now asks to set up two-step sign-in (review B-3). Synthetic data only. */
const owed = { status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'MFA_REQUIRED', message: 'Set up multi-factor authentication to continue.', errors: {} }) };

const CASES = [
  { who: 'a patient on Home', doctor: null, path: '/', refused: '**/api/v1/walk-ins/queue' },
  { who: 'a doctor on My appointments', doctor: 'VERIFIED', path: '/doctor/appointments', refused: /\/api\/v1\/appointments(\?.*)?$/ },
] as const;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const { who, doctor, path, refused } of CASES) {
      test(`${who} is told why, asks no more and can sign out`, async ({ page }) => {
        await mockApi(page, { signedIn: true, doctor });
        let asked = 0;
        await page.route(refused, (route) => {
          asked += 1;
          return route.fulfill(owed);
        });
        await page.route('**/api/v1/auth/logout', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null, meta: {}, message: null }) }));
        await page.goto(path);

        await expect(page.getByText(/needs two-step sign-in set up/)).toBeVisible({ timeout: 45_000 });
        await expect(page.getByText('Set up multi-factor authentication to continue.')).toHaveCount(0);
        const out = page.getByRole('button', { name: 'Sign out' });
        expect((await out.boundingBox())?.height).toBeGreaterThanOrEqual(48);
        await expectNoHorizontalScroll(page);
        expect(await axeViolations(page)).toEqual([]);
        const before = asked;
        await page.waitForTimeout(2_000);
        expect(asked).toBe(before);

        await out.click();
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
      });
    }
  });
}
