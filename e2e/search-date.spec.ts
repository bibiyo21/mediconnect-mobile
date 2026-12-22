import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';

/** Open times on any date, as web has. The API is mocked; synthetic data only. */
const manila = (days: number) => new Date(Date.now() + 8 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('a typed date is searched; a date out of range is refused and not sent', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      const dates: (string | null)[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/search/doctors')) dates.push(new URL(r.url()).searchParams.get('available_date'));
      });
      await page.goto('/search');
      await page.getByRole('radio', { name: 'Pick a date' }).click({ timeout: 45_000 });
      const field = page.getByLabel('Date (year-month-day)', { exact: true });
      await field.fill(manila(40).replaceAll('-', ''));
      await expect(page.getByText(/Choose a date from today to/)).toBeVisible();
      await field.fill(manila(10).replaceAll('-', ''));
      await expect(page.getByText(/Showing doctors with an open time on/)).toBeVisible();
      await expect.poll(() => dates.at(-1)).toBe(manila(10));
      expect(dates).not.toContain(manila(40));
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
