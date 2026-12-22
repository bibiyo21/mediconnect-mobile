import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi } from './helpers';
import { CARD, HMO, mockHmo } from './hmo-fixtures';

for (const scheme of ['light', 'dark'] as const) {
  test(`HMO cards list, add and edit: no overflow or axe violations (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page, { signedIn: true });
    await mockHmo(page);
    for (const [path, ready] of [
      ['/hmo-cards', 'Card ••••4321'],
      ['/hmo-cards/new', 'Card number'],
      [`/hmo-cards/${CARD}`, 'New card number (leave blank to keep it)'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByText(ready, { exact: false }).first()).toBeVisible({ timeout: 45_000 });
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
    }
  });
}

test('empty list from the account screen', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await mockHmo(page, { empty: true });
  await page.goto('/account');
  await page.getByRole('button', { name: 'HMO cards' }).click({ timeout: 45_000 });
  await expect(page.getByText('You have no saved HMO cards.')).toBeVisible();
});

test('adding a card: an unlisted name is matched first, the card is sent once and the number is stored nowhere', async ({ page }) => {
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  await mockApi(page, { signedIn: true });
  await mockHmo(page);
  await page.goto('/hmo-cards');
  await page.getByRole('button', { name: 'Add a card' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Save card' }).click();
  // The first invalid field takes focus, so its message is on screen.
  await expect(page.getByLabel('Find an HMO')).toBeFocused();
  await expect(page.getByText('Choose an HMO, or send us its name if it is not listed.')).toBeInViewport();

  await page.getByRole('button', { name: 'My HMO is not listed' }).click();
  await page.getByLabel('HMO name, as written on your card').fill('Sampel Health');
  await page.getByRole('button', { name: 'Send for review' }).click();
  await page.getByRole('button', { name: 'Use Sample Health HMO' }).click();
  await expect(page.getByText('You chose Sample Health HMO from our list.')).toBeVisible();

  await page.getByRole('radio', { name: 'Sample Gold' }).click();
  await page.getByLabel('Card number').fill('ZZ-9988-7766');
  await page.getByLabel('Name on the card').fill('Ana Reyes');
  expect(await axeViolations(page)).toEqual([]);
  const request = page.waitForRequest((r) => r.url().endsWith('/api/v1/patients/me/hmo-memberships') && r.method() === 'POST');
  await page.getByRole('button', { name: 'Save card' }).click();
  const sent = await request;
  expect(sent.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(sent.postDataJSON()).toMatchObject({ hmo_id: HMO, hmo_plan_id: 'plan1', membership_number: 'ZZ-9988-7766', member_name: 'Ana Reyes' });
  await expect(page.getByText('The card was saved.')).toBeVisible();

  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]));
  expect(stored + logs.join('\n')).not.toContain('9988');
});

test('removing a card asks first', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await mockHmo(page);
  await page.goto('/hmo-cards');
  await page.getByRole('button', { name: /^Remove Sample Health HMO/ }).click({ timeout: 45_000 });
  await expect(page.locator(':focus')).toContainText('Remove this card');
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.getByRole('button', { name: /^Remove Sample Health HMO/ })).toBeFocused();
  await page.getByRole('button', { name: /^Remove Sample Health HMO/ }).click();
  await expect(page.getByText('Past bookings keep their record of it', { exact: false })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  const request = page.waitForRequest((r) => r.method() === 'DELETE');
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  expect((await request).url()).toContain(CARD);
  await expect(page.getByText('The card was removed.')).toBeInViewport();
  await expect(page.locator(':focus')).toContainText('The card was removed.');
});

test('a save that fails offline says so where the patient is looking', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await mockHmo(page);
  await page.goto(`/hmo-cards/${CARD}`);
  await page.getByLabel('Name on the card').fill('Ana R. Reyes', { timeout: 45_000 });
  await page.route(/\/api\/v1\/patients\/me\/hmo-memberships\/[^/?]+$/, (route) => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.getByText('We could not reach MediConnect.', { exact: false })).toBeInViewport();
});
