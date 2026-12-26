/** After booking, "Pay" waits for the server; while finance checks a payment, nothing invites another booking. Synthetic data only. */
import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, patientProfile, refused } from './helpers';
import { anAppointment, aPayment, type Data } from '../testing/contract';

const DOCTOR = '01a1ed01-0000-7000-8000-00000000d001';
const HOLD = '01a1ee01-0000-7000-8000-00000000b001';
const START = '2030-01-15T01:00:00Z';
const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const php = (amount: number) => ({ amount, currency: 'PHP' });
const REVIEW = 'We received a payment that does not match the amount. Our finance team is checking it. Do not pay again.';
const INVITES = /[Bb]ook (again|another|a new|a later)/;

const visit = (over: Parameters<typeof anAppointment>[0]) => anAppointment({
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: DOCTOR, display_name: 'Dr. Ana Reyes' },
  status: 'PENDING_PAYMENT', fee: php(65000), hold_expires_at: START, due_online: php(65000), paid_online: php(0), due_at_clinic: php(0), ...over,
});

const check = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
};

/** Books a time; `read` answers the visit read of the screen that follows. */
async function book(page: Page, read: (route: Route) => unknown) {
  const booked: unknown[] = [];
  await page.route(/\/availability\/holds$/, (route) => route.fulfill(reply<Data<'/availability/holds', 'post'>>({ reservation_id: HOLD, slot_id: 'x', starts_at: START, ends_at: START, expires_at: new Date(Date.now() + 600_000).toISOString() }, 201)));
  await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>([])));
  await page.route(/\/api\/v1\/appointments$/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill(reply<Data<'/appointments'>>([]));
    booked.push(route.request().postDataJSON());
    return route.fulfill(reply<Data<'/appointments', 'post'>>(visit({}), 201));
  });
  await page.route(/\/api\/v1\/appointments\/ap1$/, read);
  await page.goto(`/directory/book/${DOCTOR}`);
  await page.getByRole('radio', { name: '9:00 AM' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Hold this time' }).click();
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  return booked;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode, 320 px`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 320, height: 700 } });
    test.beforeEach(({ page }) => mockApi(page, { signedIn: true }));

    test('after booking: loading, a failed read with a retry, then "Pay"', async ({ page }) => {
      let held: Route | undefined;
      let failing = true;
      // The app retries a failed read by itself, so the read keeps failing until "Try again".
      const booked = await book(page, (route) => {
        if (!held) held = route;
        else return route.fulfill(failing ? refused(500, 'SERVER_ERROR', 'Server error.') : reply<Data<'/appointments/{id}'>>(visit({ allowed_actions: ['pay'] })));
      });
      await expect(page.getByText(/It is listed in My visits/)).toBeVisible();
      await expect(page.getByText('Checking payment', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'View this visit' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
      await check(page);

      await expect.poll(() => !!held).toBe(true);
      await held!.fulfill(refused(500, 'SERVER_ERROR', 'Server error.'));
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/It is listed in My visits/)).toBeVisible();
      await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
      await check(page);

      failing = false;
      await page.getByRole('button', { name: 'Try again' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Pay ₱650.00' })).toBeVisible();
      await check(page);
      expect(booked).toHaveLength(1);
    });

    test('after booking: the server’s reason instead of "Pay"', async ({ page }) => {
      await book(page, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(visit({ allowed_actions: ['cancel'], pay_blocked_reason: 'payment_under_review' }))));
      await expect(page.getByText(`${REVIEW} Your visit is not confirmed.`)).toBeVisible();
      await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
      await expect(page.getByText(INVITES)).toHaveCount(0);
      await page.getByRole('button', { name: 'View this visit' }).focus();
      await expect(page.getByRole('button', { name: 'View this visit' })).toBeFocused();
      await check(page);
    });

    test('an expired visit that finance checks offers no other booking, here and on return from payment', async ({ page }) => {
      const expired = visit({ status: 'EXPIRED', expiry_reason: 'PAYMENT_TOO_LATE_FOR_CLINIC', hold_expires_at: '2020-01-01T00:00:00Z' });
      const checked = aPayment({ status: 'FAILED', under_review: true, appointment_status: 'EXPIRED', next_action: null });
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(expired)));
      await page.route(/\/api\/v1\/appointments\/ap1\/payment$/, (route) => route.fulfill(reply<Data<'/appointments/{id}/payment'>>(checked)));
      await page.route(/\/api\/v1\/payments\/latest$/, (route) => route.fulfill(reply<Data<'/payments/latest'>>(checked)));

      await page.goto('/appointments/ap1');
      await expect(page.getByText(REVIEW)).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('Contact the clinic about it.', { exact: true })).toBeVisible();
      await expect(page.getByText(INVITES)).toHaveCount(0);
      await expect(page.getByRole('button', { name: INVITES })).toHaveCount(0);
      await expect(page.getByRole('link', { name: INVITES })).toHaveCount(0);
      await check(page);

      await page.goto('/payments/return');
      await expect(page.getByText(REVIEW)).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText(INVITES)).toHaveCount(0);
      await expect(page.getByRole('button', { name: INVITES })).toHaveCount(0);
      await check(page);
    });
  });
}
