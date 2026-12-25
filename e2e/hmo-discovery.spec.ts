import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok, refused } from './helpers';
import { HMO, mockHmo } from './hmo-fixtures';
import type { Data, Schema } from '../testing/contract';

/** Accepted HMOs on the doctor page and the HMO search filter (7M-2). Synthetic data only. */
const DOCTOR = '01a1ed01-0000-7000-8000-00000000d001';
const accepted: Schema<'PublicAcceptedHmoResource'> = { hmo: { id: HMO, name: 'Sample Health HMO', regulator_not_listed: false }, plan: { id: 'plan1', name: 'Sample Gold' }, clinic_location_id: null, consultation_type: 'ONLINE', loa_required: true };
const reply = <T = never,>(data: NoInfer<T>) => ok<T>(data);

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('the doctor page lists accepted HMOs without promising coverage', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route(/\/accepted-hmos$/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/accepted-hmos'>>([accepted])));
      await page.goto(`/directory/doctor/${DOCTOR}`);
      await expect(page.getByText('Online, Sample Gold plan only, approval letter (LOA) needed')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText(/This is not a promise of coverage/)).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
    });

    test('search filters by an HMO and the filter can be removed', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await mockHmo(page);
      await page.goto('/search');
      await page.getByRole('button', { name: 'Filter by HMO' }).click({ timeout: 45_000 });
      const request = page.waitForRequest((r) => r.url().includes('/search/doctors') && r.url().includes(`hmo_id=${HMO}`));
      await page.getByRole('radio', { name: 'Sample Health HMO' }).click();
      await request;
      await expect(page.getByText('HMO: Sample Health HMO')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Remove HMO filter' }).click();
      await expect(page.getByRole('button', { name: 'Filter by HMO' })).toBeVisible();
    });
  });
}

test('the doctor page says when no acceptance is checked, and can retry a failure', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  let fail = true;
  await page.route(/\/accepted-hmos$/, (route) => route.fulfill(fail ? refused(500) : reply<Data<'/doctors/{doctorId}/accepted-hmos'>>([])));
  await page.goto(`/directory/doctor/${DOCTOR}`);
  await expect(page.getByText('Accepted HMOs could not be loaded.')).toBeVisible({ timeout: 45_000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/No HMO acceptance has been checked/)).toBeVisible();
});

test('an HMO that is not on the register is shown with a warning', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await mockHmo(page);
  await page.route(/\/accepted-hmos$/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/accepted-hmos'>>([{ ...accepted, hmo: { ...accepted.hmo, regulator_not_listed: true } }])));
  await page.route(/\/api\/v1\/search\/hmos(\?.*)?$/, (route) => route.fulfill(reply<Data<'/search/hmos'>>([{ id: HMO, name: 'Sample Health HMO', organization_type: 'HMO', regulator_not_listed: true }])));
  await page.goto(`/directory/doctor/${DOCTOR}`);
  await expect(page.getByText(/cannot be used for a new booking/)).toBeVisible({ timeout: 45_000 });
  expect(await axeViolations(page)).toEqual([]);
  await page.goto('/search');
  await page.getByRole('button', { name: 'Filter by HMO' }).click({ timeout: 45_000 });
  await page.getByRole('radio', { name: 'Sample Health HMO (not on the regulator’s list)' }).click();
  await expect(page.getByText(/cannot be used for a new booking/)).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});
