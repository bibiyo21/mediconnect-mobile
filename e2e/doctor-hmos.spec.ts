import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';
import { HMO, mockAcceptances, mockHmo } from './hmo-fixtures';

/* 7M-4: the doctor's own online HMO acceptance, API mocked with synthetic data. */

async function open(page: Page, doctor: 'VERIFIED' | 'REGISTERED' = 'VERIFIED') {
  await mockApi(page, { signedIn: true, doctor });
  await mockHmo(page);
  const state = await mockAcceptances(page);
  await page.goto('/doctor/hmos');
  await expect(page.getByRole('heading', { name: 'Online HMO acceptance' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText('Verified. Shown to patients while your profile, the HMO and the plan are active. It does not promise coverage.')).toBeVisible();
  return state;
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the list and the form have no axe violations or sideways scroll (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await expect(page.getByText('Rejected. Patients do not see it.')).toBeVisible();
    await page.getByRole('radio', { name: 'Sample Health HMO' }).click();
    await expect(page.getByRole('radio', { name: 'All plans' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
    const box = await page.getByRole('button', { name: 'Send for review' }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
  });
}

test('a sent HMO waits for review and is never called accepted; a verified one can be ended', async ({ page }) => {
  const state = await open(page);
  await page.getByRole('radio', { name: 'Sample Health HMO' }).click();
  await page.getByRole('radio', { name: 'All plans' }).click();
  await page.getByLabel('Accepted from').fill('2027-01-01');
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByText('Waiting for review. Not verified. Patients do not see it.')).toBeVisible();
  expect(state.bodies).toEqual([{ hmo_id: HMO, hmo_plan_id: null, consultation_type: 'ONLINE', effective_from: '2027-01-01', effective_until: null, loa_required: null }]);

  await page.getByRole('button', { name: 'End acceptance of Sample Health HMO from 15 January 2026' }).click();
  await page.getByRole('button', { name: 'Yes, end acceptance' }).click();
  await expect(page.getByText('Ended. Patients do not see it.')).toBeVisible();
});

test('an unverified doctor cannot add one', async ({ page }) => {
  await mockApi(page, { signedIn: true, doctor: 'REGISTERED' });
  await mockHmo(page);
  await mockAcceptances(page);
  await page.goto('/doctor/hmos');
  await expect(page.getByText('You can add HMO acceptance once your doctor profile is verified.')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('button', { name: 'Send for review' })).toHaveCount(0);
});
