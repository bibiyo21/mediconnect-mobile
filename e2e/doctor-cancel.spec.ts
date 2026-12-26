import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, refused } from './helpers';
import { anAppointment, type Data } from '../testing/contract';

/** A doctor cancels a visit of their own patient. The API is mocked; synthetic data only. */
type Detail = Data<'/appointments/{id}'>;

const UNKNOWN = 'We do not know whether the cancellation went through. Press "Cancel visit" again; it will not cancel twice.';

/** A small server: the list and the single read follow what the cancel does. `lose` drops that many answers. */
async function server(page: Page, over: Partial<Detail> = {}, lose = 0) {
  await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
  const state = { visit: anAppointment({ allowed_actions: ['cancel'], ...over }), sent: [] as { key: string; body: unknown }[], reads: 0, lose };
  await page.route(/\/api\/v1\/appointments\?.*$/, (route) =>
    route.fulfill(answer<Data<'/appointments'>>(new URL(route.request().url()).searchParams.get('status') ? [] : [state.visit], 200, { next_cursor: null })),
  );
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => {
    state.reads += 1;
    return route.fulfill(answer<Detail>(state.visit));
  });
  await page.route(/\/api\/v1\/appointments\/ap1\/cancel$/, (route) => {
    state.sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() });
    if (state.lose > 0) {
      state.lose -= 1;
      return route.abort();
    }
    state.visit = { ...state.visit, status: 'CANCELLED', allowed_actions: [] };
    return route.fulfill(answer<Data<'/appointments/{id}/cancel', 'post'>>(state.visit));
  });
  return state;
}

/** The mouse is not used: Enter on the focused control (the shared radio does not answer Space on web). */
async function press(page: Page, name: string | RegExp, role: 'button' | 'radio' = 'button') {
  const control = page.getByRole(role, { name });
  await control.focus();
  await expect(control).toBeFocused();
  await page.keyboard.press('Enter');
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('cancel with a reason, by keyboard, on a 320 px screen', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 });
      const state = await server(page, { has_open_reschedule_proposal: true });
      await page.goto('/doctor/appointments');
      await expect(page.getByRole('button', { name: 'Visit options MC-TEST' })).toBeVisible({ timeout: 45_000 });
      expect(state.reads).toBe(0);
      await press(page, 'Visit options MC-TEST');
      await press(page, 'Cancel visit');
      await expect(page.getByRole('heading', { name: 'Cancel this visit?' })).toBeFocused();
      await expect(page.getByText('The visit of Ana Reyes on 15 January 2030, 9:00 AM (Philippine time) is cancelled and the time is released. This cannot be undone.')).toBeVisible();
      await expect(page.getByText('A new time was proposed for this visit. Cancelling closes that proposal.')).toBeVisible();
      await expect(page.getByText('If the patient paid online, a refund request goes to MediConnect Finance.')).toBeVisible();
      await expect(page.getByRole('radio')).toHaveCount(3);
      await expect(page.getByText('The patient asked to cancel')).toHaveCount(0);
      await press(page, 'Cancel visit');
      await expect(page.getByRole('alert').filter({ hasText: 'Choose a reason.' })).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      await press(page, 'Keep visit');
      await expect(page.getByRole('button', { name: 'Cancel visit' })).toBeFocused();
      await press(page, 'Cancel visit');
      await press(page, 'The doctor is not available', 'radio');
      await press(page, 'Cancel visit');
      await expect(page.getByText('The visit is cancelled.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Visit options MC-TEST' })).toHaveCount(0);
      expect(state.sent.map((s) => s.body)).toEqual([{ reason: 'DOCTOR_UNAVAILABLE' }]);
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
    });

    test('a lost answer on an online visit keeps the key for the retry', async ({ page }) => {
      const state = await server(page, { consultation_type: 'ONLINE', location: null }, 1);
      await page.goto('/doctor/appointments');
      await page.getByRole('button', { name: 'Visit options MC-TEST' }).click({ timeout: 45_000 });
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await page.getByRole('radio', { name: 'Other reason' }).click();
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await expect(page.getByText(UNKNOWN)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('The visit is cancelled.')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Check this visit' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Keep visit' })).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await expect(page.getByText('The visit is cancelled.')).toBeVisible();
      expect(state.sent).toHaveLength(2);
      expect(state.sent[1]).toEqual(state.sent[0]);
      expect(state.sent[0].key).toBeTruthy();
    });

    test('a failed read, a refusal, offline', async ({ page, context }) => {
      await server(page);
      let failRead = true;
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => (failRead ? route.fulfill(refused(500)) : route.fallback()));
      await page.route(/\/api\/v1\/appointments\/ap1\/cancel$/, (route) => route.fulfill(refused(403, 'FORBIDDEN', 'You cannot cancel a visit you booked as the clinic or doctor.')));
      await page.goto('/doctor/appointments');
      await page.getByRole('button', { name: 'Visit options MC-TEST' }).click({ timeout: 45_000 });
      await expect(page.getByText('We could not check this visit.')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Cancel visit' })).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
      failRead = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await page.getByRole('radio', { name: 'The clinic is closed' }).click();
      await context.setOffline(true);
      await expect(page.getByRole('button', { name: 'Cancel visit' })).toBeDisabled();
      await context.setOffline(false);
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await expect(page.getByText('You cannot cancel this visit here. If it is your own visit, or of someone you act for, use the patient part of the app. Otherwise ask the clinic.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
