import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import { Data, Schema, anAccount, SignedIn } from '../testing/contract';

/** The patient's visits (6M-2). The API is mocked; synthetic data only. */
const reply = <T = never,>(data: NoInfer<T>, meta: object = {}) => answer<T>(data, 200, meta);
const refuse = (status: number, code: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code, message: 'Refused.', errors: {} }) });

const summary: Schema<'AppointmentResource'> = {
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Lia', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 's1', name: 'Consultation' },
  payer_type: 'HMO', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false,
};
const detail = (over: Partial<Data<'/appointments/{id}'>> = {}): Data<'/appointments/{id}'> => ({
  ...summary, history: [], allowed_actions: ['cancel'], reschedule_proposal: null, doctor_service_mode_id: 'm1',
  cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null },
  coverage: { id: 'cov1', status: 'UNAVAILABLE', loa_required: null, checked_at: null, self_pay_consented: false, blocking_reason: null }, clinic_payment: null, ...over,
});

async function mockVisits(page: Page, { list }: { list?: (route: Route) => unknown } = {}) {
  const sent: { path: string; key: string | undefined; body: unknown }[] = [];
  let current = detail();
  await mockApi(page, { signedIn: true });
  await page.route(/\/api\/v1\/appointments(\?.*)?$/, (route) => {
    if (list) return list(route);
    const url = new URL(route.request().url());
    const past = url.searchParams.has('to');
    return route.fulfill(reply<Data<'/appointments'>>(past ? [] : [summary], { next_cursor: null }));
  });
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(current)));
  const record = (route: Route) => {
    const r = route.request();
    sent.push({ path: new URL(r.url()).pathname, key: r.headers()['idempotency-key'], body: r.postDataJSON() });
  };
  await page.route(/\/hmos\/coverage-checks\/cov1\/self-pay-consent$/, (route) => {
    record(route);
    current = detail({ coverage: { ...current.coverage!, self_pay_consented: true } });
    return route.fulfill(reply<Data<'/hmos/coverage-checks/{id}/self-pay-consent', 'post'>>({ appointment_id: 'ap1' }));
  });
  await page.route(/\/appointments\/ap1\/cancel$/, (route) => {
    record(route);
    current = detail({ status: 'CANCELLED', cancelled_by_party: 'PATIENT', allowed_actions: [], cancellation_preview: null });
    return route.fulfill(reply<Data<'/appointments/{id}/cancel', 'post'>>(current));
  });
  return sent;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('from home to a visit: agree to pay, then cancel', async ({ page }) => {
      const sent = await mockVisits(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'Open my visits' }).click({ timeout: 45_000 });
      await expect(page.getByText('For Lia Reyes · Reference MC-TEST-0001')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      await page.getByRole('button', { name: 'View visit MC-TEST-0001' }).click();
      await expect(page.getByText('HMO coverage: HMO could not be reached')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Pay the fee myself' }).click();
      await expect(page.getByText('Tick the box to agree.')).toBeVisible();
      expect(sent).toHaveLength(0);
      await page.getByRole('checkbox', { name: 'I agree to pay ₱650.00 myself at the clinic.' }).click();
      await page.getByRole('button', { name: 'Pay the fee myself' }).click();
      await expect(page.getByText(/You agreed to pay ₱650.00 yourself/)).toBeVisible();

      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await expect(page.getByText(/Cancelling will not open a refund request/)).toBeVisible();
      await page.getByRole('radio', { name: 'I booked it by mistake' }).click();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Yes, cancel it' }).click();
      await expect(page.getByText('The visit was cancelled.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Cancel visit' })).toHaveCount(0);
      expect(sent.map((s) => s.body)).toEqual([{ consent: true, accepted_fee_amount: 65000 }, { reason: 'BOOKED_BY_MISTAKE', expected_refund_eligibility: null, expected_refund_by_itself: false }]);
      expect(sent.every((s) => Boolean(s.key))).toBe(true);
    });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: coverage that cannot be confirmed says why, and the visit stays booked`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockVisits(page);
    await page.route(/\/api\/v1\/appointments\/ap1$/, (route) =>
      route.fulfill(reply<Data<'/appointments/{id}'>>(detail({ coverage: { id: 'cov1', status: 'PENDING', loa_required: null, checked_at: null, self_pay_consented: false, blocking_reason: { code: 'membership_not_valid_on_date', message: 'The card is not valid on the visit date.' } } }))),
    );
    await page.goto('/appointments/ap1');
    await expect(page.getByText(/cannot be confirmed for this visit as it stands\. The card is not valid/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/Your visit is still booked/)).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
  });
}

test('a link opens the visit, and an unknown one says so', async ({ page }) => {
  await mockVisits(page);
  await page.goto('/appointments/ap1');
  await expect(page.getByText('Reference MC-TEST-0001', { exact: true })).toBeVisible({ timeout: 45_000 });
  // Opened straight from a link there is still a way Home.
  await page.getByRole('button', { name: 'My visits', exact: true }).click();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open my visits' })).toBeVisible();
  await page.route(/\/api\/v1\/appointments\/nope$/, (route) => route.fulfill(refuse(404, 'NOT_FOUND')));
  await page.goto('/appointments/nope');
  await expect(page.getByText('We could not find that visit.')).toBeVisible({ timeout: 45_000 });
  expect(await axeViolations(page)).toEqual([]);
});

test('past visits are empty, a failed load can be retried, and offline is said', async ({ page, context }) => {
  let fail = true;
  await mockVisits(page, { list: (route) => route.fulfill(fail ? refuse(500, 'SERVER_ERROR') : reply<Data<'/appointments'>>([], { next_cursor: null })) });
  await page.goto('/appointments');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('You have no upcoming visits.')).toBeVisible();
  await page.getByRole('radio', { name: 'Past' }).click();
  await expect(page.getByText('You have no past visits.')).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await context.setOffline(true);
  await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
});

test('show more follows the cursor', async ({ page }) => {
  await mockVisits(page, {
    list: (route) => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      return route.fulfill(cursor ? reply<Data<'/appointments'>>([{ ...summary, id: 'ap2', reference_code: 'MC-TEST-0002' }], { next_cursor: null }) : reply<Data<'/appointments'>>([summary], { next_cursor: 'c2' }));
    },
  });
  await page.goto('/appointments');
  await page.getByRole('button', { name: 'Show more' }).click({ timeout: 45_000 });
  await expect(page.getByText(/MC-TEST-0002/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('a refused or unanswered cancel is said beside the button, in view', async ({ page }) => {
  await mockVisits(page);
  let answer: 'changed' | 'drop' = 'changed';
  await page.route(/\/appointments\/ap1\/cancel$/, (route) =>
    answer === 'drop'
      ? route.abort()
      : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'CONFLICT', reason_code: 'refund_changed', message: 'Refused.', errors: {} }) }),
  );
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Cancel visit' }).click({ timeout: 45_000 });
  await page.getByRole('radio', { name: 'Another reason' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText(/refund outcome changed, so nothing was cancelled/)).toBeInViewport();
  expect(await axeViolations(page)).toEqual([]);
  answer = 'drop';
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText(/We do not know whether the cancellation went through/)).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Keep my visit' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check this visit' }).click();
  await expect(page.getByText('This visit is still booked: no cancellation is recorded.')).toBeInViewport();
});

test('a link opened while signed out is followed after sign-in, with a way back', async ({ page }) => {
  await mockVisits(page);
  // Signed out until the sign-in: from then on the server knows the browser.
  let signedIn = false;
  await page.route('**/api/v1/auth/me', (route) => (signedIn ? route.fallback() : route.fulfill(refuse(401, 'UNAUTHENTICATED'))));
  await page.route('**/api/v1/auth/login', (route) => {
    signedIn = true;
    return route.fulfill(reply<SignedIn>({ user: anAccount(), device_id: 'd1', mfa: { setup_required: false, setup_url: null } }));
  });
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Sign in' }).click({ timeout: 45_000 });
  await page.getByLabel('Email or mobile number').fill('patient@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Reference MC-TEST-0001', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'My visits', exact: true }).click();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.getByText(/Welcome to MediConnect/)).toBeVisible();
});
