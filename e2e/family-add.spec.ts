import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Adding a family member when the answer is lost, then refused (review-6m5c m-1). Synthetic data only. */
const failure = (status: number, errors: object = {}) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'X', message: 'Nope.', errors }) });

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('an unanswered add is locked and resent with its key; a refusal unlocks it for a new one', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      const keys: string[] = [];
      await page.route('**/api/v1/patients/me/dependents', (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        keys.push(route.request().headers()['idempotency-key']);
        if (keys.length === 1) return route.fulfill(failure(504));
        if (keys.length === 2) return route.fulfill(failure(422, { first_name: ['That name is not allowed.'] }));
        return route.fallback();
      });
      await page.goto('/family/new');
      await page.getByLabel('First name', { exact: true }).fill('Lia', { timeout: 45_000 });
      await page.getByLabel('Last name', { exact: true }).fill('Sample');
      await page.getByLabel('Date of birth', { exact: true }).fill('20180310');
      await page.getByRole('radio', { name: 'Child', exact: true }).click();
      await page.getByRole('checkbox').click();
      await page.getByRole('button', { name: 'Add family member' }).click();

      await expect(page.getByText(/We do not know whether they were added/)).toBeVisible();
      await expect(page.getByLabel('First name', { exact: true })).not.toBeEditable();
      // The list as the server has it now, before anyone adds again (review-6m5d m-2).
      await expect(page.getByText('Your family list now')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('That name is not allowed.')).toBeVisible();
      await page.getByLabel('First name', { exact: true }).fill('Lea');
      await page.getByRole('button', { name: 'Add family member' }).click();
      await expect.poll(() => keys.length).toBe(3);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).not.toBe(keys[1]);
    });
  });
}
