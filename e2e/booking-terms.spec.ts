/** The clinic's booking terms and the doctor's answer (booking fees increment 19). The API is mocked; synthetic data only. */
import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, patientProfile, refused } from './helpers';
import { anAppointment, someTerms, type Data, type Schema } from '../testing/contract';

const DOCTOR = '01a1ed01-0000-7000-8000-00000000d001';
const HOLD = '01a1ee01-0000-7000-8000-00000000b001';
const START = '2030-01-15T01:00:00Z';
const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const php = (amount: number) => ({ amount, currency: 'PHP' });

const appointment = (over: Partial<Schema<'AppointmentResource'>>): Schema<'AppointmentResource'> => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: START, ends_at: START, timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: DOCTOR, display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 'ps1', name: 'Consultation' },
  payer_type: 'SELF_PAY', fee: php(65000), hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, ...over,
});

const clinicOrOnline = someTerms({
  reservation_id: HOLD, reservation_fee: php(0),
  payment_options: [
    { choice: 'CLINIC', online_due: php(0), at_clinic_due: php(65000), approval_mode: 'MANUAL' },
    { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) },
  ],
});

/** A held time whose terms are `terms()`; returns the bodies and keys of the bookings sent. */
async function mockTerms(page: Page, terms: () => ReturnType<typeof someTerms>, book: (n: number) => ReturnType<typeof refused>) {
  const sent: { body: Record<string, unknown>; key: string | undefined }[] = [];
  await mockApi(page, { signedIn: true });
  await page.route(/\/availability\/holds$/, (route) => route.fulfill(reply<Data<'/availability/holds', 'post'>>({ reservation_id: HOLD, slot_id: 'x', starts_at: START, ends_at: START, expires_at: new Date(Date.now() + 600_000).toISOString() }, 201)));
  await page.route(/\/availability\/holds\/[^/]+\/terms(\?.*)?$/, (route) => route.fulfill(reply<Data<'/availability/holds/{reservationId}/terms'>>(terms())));
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(anAppointment({ id: 'ap1', status: 'PENDING_PAYMENT', allowed_actions: ['pay'], hold_expires_at: START, due_at_clinic: php(50000), paid_online: php(0), due_online: php(20000) }))));
  await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>([])));
  await page.route(/\/api\/v1\/appointments$/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill(reply<Data<'/appointments'>>([]));
    sent.push({ body: route.request().postDataJSON() as Record<string, unknown>, key: route.request().headers()['idempotency-key'] });
    return route.fulfill(book(sent.length));
  });
  return sent;
}

async function hold(page: Page) {
  await page.goto(`/directory/book/${DOCTOR}`);
  await page.getByRole('radio', { name: '9:00 AM' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Hold this time' }).click();
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('pay at a clinic that approves by hand, on a 320 px screen', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 });
      const sent = await mockTerms(page, () => clinicOrOnline, () => reply<Data<'/appointments', 'post'>>(appointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', due_at_clinic: php(65000) }), 201));
      await hold(page);
      await expect(page.getByText('How do you want to pay?')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Book this time' }).click();
      await expect(page.getByText('Choose how to pay.')).toBeVisible();
      expect(sent).toHaveLength(0);
      // Reached and chosen with the keyboard alone (Enter: react-native-web gives Space to buttons only).
      await page.getByRole('radio', { name: /Pay at the clinic/ }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText(/The clinic must approve your request/)).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Send booking request' }).click();
      await expect(page.getByText(/The clinic has until 14 January 2030, 11:00 AM/)).toBeVisible();
      await expect(page.getByLabel('To pay at the clinic: ₱650.00')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      expect(sent[0].body).toEqual({ reservation_id: HOLD, payer_type: 'SELF_PAY', accepted_terms: 'hash-1', payment_choice: 'CLINIC' });
    });

    test('the doctor declines a waiting request after a second press', async ({ page }) => {
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      let waiting = [appointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z' })];
      const answered: string[] = [];
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>(new URL(route.request().url()).searchParams.get('status') ? waiting : [])));
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>({
        ...appointment({ status: 'PENDING_CONFIRMATION' }), history: [], allowed_actions: ['approve', 'decline'], reschedule_proposal: null, cancellation_preview: null, coverage: null, clinic_payment: null, doctor_service_mode_id: 'sm1',
      })));
      await page.route(/\/api\/v1\/appointments\/ap1\/(approve|decline)$/, (route) => {
        answered.push(route.request().url().split('/').at(-1)!);
        waiting = [];
        return route.fulfill(reply<Data<'/appointments/{id}/decline', 'post'>>(appointment({ status: 'CANCELLED' })));
      });
      await page.goto('/doctor/appointments');
      await expect(page.getByText('Waiting for your answer (1)')).toBeVisible({ timeout: 45_000 });
      await page.getByRole('button', { name: 'Answer request MC-TEST-0001' }).click();
      await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Decline', exact: true }).click();
      await expect(page.getByText(/Decline this request\?/)).toBeVisible();
      expect(answered).toEqual([]);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Yes, decline it' }).click();
      await expect(page.getByText('You declined the request. The time is released and the patient is told.')).toBeVisible();
      expect(answered).toEqual(['decline']);
    });
  });
}

test('changed terms book nothing and are shown before asking again', async ({ page }) => {
  let terms = someTerms({ reservation_id: HOLD });
  const sent = await mockTerms(page, () => terms, (n) => {
    if (n > 1) return reply<Data<'/appointments', 'post'>>(appointment({ status: 'PENDING_PAYMENT', hold_expires_at: START, due_at_clinic: php(50000), paid_online: php(0), due_online: php(20000) }), 201);
    terms = someTerms({ reservation_id: HOLD, terms_hash: 'hash-2', consultation_fee: php(70000), total_due: php(70000) });
    return { status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'INVALID_STATE_TRANSITION', reason_code: 'terms_changed', message: 'Changed.', errors: {} }) };
  });
  await hold(page);
  await page.getByRole('radio', { name: /Pay the reservation fee:/ }).click();
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  await expect(page.getByText(/so nothing was booked/)).toBeVisible();
  await expect(page.getByText('Consultation fee: was ₱650.00, now ₱700.00')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole('radio', { name: /Pay the reservation fee:/ }).click();
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  await expect(page.getByRole('button', { name: 'Pay ₱200.00' })).toBeVisible();
  expect(sent[1].body.accepted_terms).toBe('hash-2');
  expect(sent[1].key).not.toBe(sent[0].key);
});

test('a failed read of the terms offers a retry and no booking', async ({ page }) => {
  await mockTerms(page, () => clinicOrOnline, () => reply<Data<'/appointments', 'post'>>(appointment({}), 201));
  let fail = true;
  await page.route(/\/availability\/holds\/[^/]+\/terms(\?.*)?$/, (route) => route.fulfill(fail ? refused(500, 'SERVER_ERROR', 'Server error.') : reply<Data<'/availability/holds/{reservationId}/terms'>>(clinicOrOnline)));
  await hold(page);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Book this time' })).toBeDisabled();
  expect(await axeViolations(page)).toEqual([]);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('How do you want to pay?')).toBeVisible();
});

test('a 404 that is not from the API blocks booking and offers a retry', async ({ page }) => {
  const sent = await mockTerms(page, () => clinicOrOnline, () => reply<Data<'/appointments', 'post'>>(appointment({}), 201));
  let fail = true;
  await page.route(/\/availability\/holds\/[^/]+\/terms(\?.*)?$/, (route) => route.fulfill(fail ? { status: 404, contentType: 'text/html', body: '<html><body>Not found</body></html>' } : reply<Data<'/availability/holds/{reservationId}/terms'>>(clinicOrOnline)));
  await hold(page);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Book this time' })).toBeDisabled();
  expect(await axeViolations(page)).toEqual([]);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('How do you want to pay?')).toBeVisible();
  expect(sent).toHaveLength(0);
});

test('a fee that is never returned: said before booking and again when cancelling part of it, on a 320 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await mockTerms(page, () => someTerms({ reservation_id: HOLD, cancellation: { rule: 'NON_REFUNDABLE', free_cancellation_hours: 24, free_cancel_until: null, kept_after_deadline: php(20000) } }), () => reply<Data<'/appointments', 'post'>>(appointment({}), 201));
  await hold(page);
  await expect(page.getByText(/The reservation fee is not refundable\. If you paid online and cancel, ₱200\.00 is not returned\./)).toBeVisible();
  await expect(page.getByText(/Then ₱200\.00 of the money you paid online is not returned\./)).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(anAppointment({
    id: 'ap1', allowed_actions: ['cancel'], paid_online: php(65000), due_online: php(0), due_at_clinic: php(0),
    cancellation_preview: { refund_eligibility: 'PARTIAL', refund_request_amount: php(45000), free_cancel_until: null },
  }))));
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Cancel visit' }).click({ timeout: 45_000 });
  await expect(page.getByText('The reservation fee is not returned. Cancelling will open a refund request for ₱450.00. Staff must approve it before any money is returned.')).toBeVisible();
  await expect(page.getByText(/Free cancellation/)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
});
