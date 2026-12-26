import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import { anAppointment, type Card, type Data, type Schema } from '../testing/contract';

/** Booking an in-person visit (6M-1). The API is mocked; synthetic data only. */
const DOCTOR = '01a1ed01-0000-7000-8000-00000000d001';
const HOLD = '01a1ee01-0000-7000-8000-00000000b001';
const START = '2030-01-15T01:00:00Z';

const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const refuse = (status: number, code: string, message: string, errors = {}) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code, message, errors }) });

const appointment = (over: Partial<Schema<'AppointmentResource'>>): Schema<'AppointmentResource'> => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: START, ends_at: START, timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: DOCTOR, display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 'ps1', name: 'Consultation' },
  payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, ...over,
});

const card: Card = {
  id: 'card1', patient_profile_id: patientProfile.id, hmo: { id: 'h1', name: 'Sample Health HMO', listed: true, regulator_not_listed: false }, plan: null, submission: null,
  membership_number_masked: '••••4321', valid_from: null, valid_until: null, member_name: 'Ana Reyes', relationship_to_principal: null, principal_member_id: null, expired: false,
  verification_status: 'UNVERIFIED', coverage_requires_manual_confirmation: true,
};

type Handler = (route: Route) => unknown;

/** Signed in, with one dependent. `hold` and `book` answer the two writes; returns what was sent. */
async function mockBooking(page: Page, { book, hold, release, visits = [], holdMs = 600_000 }: { book?: Handler; hold?: Handler; release?: Handler; visits?: Schema<'AppointmentResource'>[]; holdMs?: number } = {}) {
  const sent: { url: string; key: string | undefined; body: Record<string, unknown> }[] = [];
  const record = (route: Route) => {
    const r = route.request();
    sent.push({ url: r.url(), key: r.headers()['idempotency-key'], body: r.postDataJSON() as Record<string, unknown> });
  };
  await mockApi(page, { signedIn: true });
  await page.route(/\/availability\/holds$/, (route) => {
    record(route);
    return hold ? hold(route) : route.fulfill(reply<Data<'/availability/holds', 'post'>>({ reservation_id: HOLD, slot_id: 'x', starts_at: START, ends_at: START, expires_at: new Date(Date.now() + holdMs).toISOString() }, 201));
  });
  await page.route(/\/availability\/holds\/[^/]+$/, (route) => (release ? release(route) : route.fulfill(reply<Data<'/availability/holds/{reservationId}', 'delete'>>({ reservation_id: HOLD, status: 'RELEASED' }))));
  await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>(visits)));
  await page.route(/\/api\/v1\/appointments$/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill(reply<Data<'/appointments'>>(visits));
    record(route);
    return book ? book(route) : route.fulfill(reply<Data<'/appointments', 'post'>>(appointment({ status: 'PENDING_PAYMENT', hold_expires_at: START }), 201));
  });
  // The screen after booking reads the visit before it offers "Pay".
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(anAppointment({ id: 'ap1', status: 'PENDING_PAYMENT', allowed_actions: ['pay'], hold_expires_at: START }))));
  await page.route(/\/patients\/me\/hmo-memberships(\?.*)?$/, (route) => route.fulfill(reply<Card[]>([card])));
  return sent;
}

async function holdFirstTime(page: Page) {
  await page.goto(`/directory/doctor/${DOCTOR}`);
  await page.getByRole('button', { name: 'Book a visit' }).click({ timeout: 45_000 });
  await page.getByRole('radio', { name: '9:00 AM' }).click();
  await page.getByRole('button', { name: 'Hold this time' }).click();
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('a self-pay visit with a fee ends on a payment needed screen', async ({ page }) => {
      const sent = await mockBooking(page);
      await page.goto(`/directory/book/${DOCTOR}`);
      await expect(page.getByRole('radio', { name: '9:00 AM' })).toBeVisible({ timeout: 45_000 });
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('radio', { name: '9:00 AM' }).click();
      await page.getByRole('radio', { name: 'Lia Reyes' }).click();
      await page.getByRole('button', { name: 'Hold this time' }).click();
      await expect(page.getByText(/This time is held for you: \d+:\d\d left/)).toBeVisible();
      await expect(page.getByText('Nothing is charged when you press Reserve this time.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Reserve this time' }).click();
      await expect(page.getByText(/You do not have a visit yet/)).toBeVisible();
      await expect(page.getByText('MC-TEST-0001')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Pay ₱650.00' })).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      expect(sent[0].body.patient_profile_id).toBe('01a1ec01-0000-7000-8000-0000000000d1');
      expect(sent[1].body).toEqual({ reservation_id: HOLD, payer_type: 'SELF_PAY' });
      expect(sent.every((s) => Boolean(s.key))).toBe(true);
    });

    test('an HMO visit is confirmed with coverage not yet confirmed', async ({ page }) => {
      const sent = await mockBooking(page, { book: (route) => route.fulfill(reply<Data<'/appointments', 'post'>>(appointment({ payer_type: 'HMO' }), 201)) });
      await holdFirstTime(page);
      await page.getByRole('radio', { name: 'Use an HMO card' }).click();
      await expect(page.getByRole('button', { name: 'Book this time' })).toBeDisabled();
      await page.getByRole('radio', { name: /Sample Health HMO/ }).click();
      await expect(page.getByRole('link', { name: 'Add an HMO card' }).or(page.getByRole('button', { name: 'Add an HMO card' }))).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Book this time' }).click();
      await expect(page.getByText(/Your HMO coverage is not confirmed yet/)).toBeVisible();
      await expect(page.getByText('Your visit is booked.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      expect(sent[1].body).toEqual({ reservation_id: HOLD, payer_type: 'HMO', hmo_membership_id: 'card1' });
    });
  });
}

test('a taken time says so and offers the times again', async ({ page }) => {
  await mockBooking(page, { hold: (route) => route.fulfill(refuse(409, 'SLOT_UNAVAILABLE', 'That time is no longer available.')) });
  await holdFirstTime(page);
  await expect(page.getByText('That time is no longer available.')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Hold this time' })).toBeVisible();
});

test('an ended hold goes back to the times', async ({ page }) => {
  await mockBooking(page, { holdMs: 3_000 });
  await holdFirstTime(page);
  await expect(page.getByText('Your hold on this time has ended. Please choose a time again.')).toBeVisible({ timeout: 15_000 });
});

test('an HMO refusal shows the reason and keeps the hold', async ({ page }) => {
  await mockBooking(page, { book: (route) => route.fulfill(refuse(422, 'VALIDATION_FAILED', 'The given data was invalid.', { hmo_membership_id: ['This doctor does not accept that HMO.'] })) });
  await holdFirstTime(page);
  await page.getByRole('radio', { name: 'Use an HMO card' }).click();
  await page.getByRole('radio', { name: /Sample Health HMO/ }).click();
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByText('This doctor does not accept that HMO.')).toBeInViewport();
  await expect(page.getByText(/This time is held for you/)).toBeVisible();
});

test('an unanswered booking is retried with the same key', async ({ page }) => {
  let calls = 0;
  const sent = await mockBooking(page, { book: (route) => (++calls === 1 ? route.abort() : route.fulfill(reply<Data<'/appointments', 'post'>>(appointment({}), 201))) });
  await holdFirstTime(page);
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  await expect(page.getByText(/We do not know whether your booking was made/)).toBeInViewport();
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  await expect(page.getByText('Your visit is booked.')).toBeVisible();
  expect(sent[2].key).toBe(sent[1].key);
});

/** Holds a time, then presses the booking button and gets no answer. */
async function unansweredBooking(page: Page, release?: Handler) {
  const sent = await mockBooking(page, { book: (route) => route.abort(), release });
  await holdFirstTime(page);
  await page.getByRole('button', { name: 'Reserve this time' }).click();
  await expect(page.getByText(/We do not know whether your booking was made/)).toBeInViewport();
  return sent;
}

test('choosing another time after no answer releases the hold and does not book again', async ({ page }) => {
  let released = 0;
  const sent = await unansweredBooking(page, (route) => (released++, route.fulfill(reply<Data<'/availability/holds/{reservationId}', 'delete'>>({ reservation_id: HOLD, status: 'RELEASED' }))));
  await page.getByRole('button', { name: 'Choose another time' }).click();
  await expect(page.getByText('The time was released. Your earlier request did not book it.')).toBeInViewport();
  expect(released).toBe(1);
  expect(sent.filter((s) => s.url.endsWith('/appointments'))).toHaveLength(1);
});

test('going back with an unanswered booking asks first', async ({ page }) => {
  await unansweredBooking(page);
  await page.goBack();
  await expect(page.getByText('Your booking may already be made. Check My visits before you book again.')).toBeInViewport();
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole('button', { name: 'Stay here' }).click();
  await expect(page.getByRole('button', { name: 'Reserve this time' })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Leave anyway' }).click();
  await expect(page.getByRole('button', { name: 'Book a visit' })).toBeVisible();
});

test('going back from the review releases the time and shows the times', async ({ page }) => {
  let released = 0;
  await mockBooking(page, { release: (route) => (released++, route.fulfill(reply<Data<'/availability/holds/{reservationId}', 'delete'>>({ reservation_id: HOLD, status: 'RELEASED' }))) });
  await holdFirstTime(page);
  await expect(page.getByText(/This time is held for you/)).toBeVisible();
  await page.goBack();
  await expect(page.getByText('The time was released.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hold this time' })).toBeVisible();
  expect(released).toBe(1);
});

test('opening the screen again shows the visit already booked with this doctor', async ({ page }) => {
  await mockBooking(page, { visits: [appointment({})] });
  await page.goto(`/directory/book/${DOCTOR}`);
  await expect(page.getByText(/You already have a visit with this doctor.*Ana, Confirmed/)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('button', { name: 'Open My visits' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
});

test('an ended session returns to the welcome screen', async ({ page }) => {
  let ended = false;
  await mockBooking(page, {
    hold: (route) => {
      ended = true;
      return route.fulfill(refuse(401, 'UNAUTHENTICATED', 'Unauthenticated.'));
    },
  });
  await page.route('**/api/v1/auth/me', (route) => (ended ? route.fulfill(refuse(401, 'UNAUTHENTICATED', 'Unauthenticated.')) : route.fallback()));
  await holdFirstTime(page);
  await expect(page.getByText(/Your session ended/)).toBeVisible();
});

test('no open times is an empty state', async ({ page }) => {
  await mockBooking(page);
  await page.route(/\/availability(\?.*)?$/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/availability'>>([])));
  await page.goto(`/directory/book/${DOCTOR}`);
  await expect(page.getByText(/No in-person times are open/)).toBeVisible({ timeout: 45_000 });
  expect(await axeViolations(page)).toEqual([]);
});

test('a failed load can be retried', async ({ page }) => {
  await mockBooking(page);
  let fail = true;
  await page.route(/\/availability(\?.*)?$/, (route) => route.fulfill(fail ? refuse(500, 'SERVER_ERROR', 'Server error.') : reply<Data<'/doctors/{doctorId}/availability'>>([])));
  await page.goto(`/directory/book/${DOCTOR}`);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/No in-person times are open/)).toBeVisible();
});

test('offline stops the hold', async ({ page, context }) => {
  await mockBooking(page);
  await page.goto(`/directory/book/${DOCTOR}`);
  await page.getByRole('radio', { name: '9:00 AM' }).click({ timeout: 45_000 });
  await context.setOffline(true);
  await expect(page.getByText('You are offline. Connect to book.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hold this time' })).toBeDisabled();
});

test('an HMO that is not on the register cannot be chosen, and a booking refused for it says so', async ({ page }) => {
  await mockBooking(page, {
    book: (route) => route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'VALIDATION_FAILED', reason_code: 'hmo_not_on_register', message: 'Refused.', errors: { hmo_membership_id: ['Refused.'] } }) }),
  });
  let unlisted = false;
  await page.route(/\/patients\/me\/hmo-memberships(\?.*)?$/, (route) => route.fulfill(reply<Card[]>([{ ...card, hmo: { ...card.hmo!, regulator_not_listed: unlisted } }])));
  await holdFirstTime(page);
  await page.getByRole('radio', { name: 'Use an HMO card' }).click();
  await page.getByRole('radio', { name: /Sample Health HMO/ }).click();
  // The register changes between choosing the card and booking.
  unlisted = true;
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByText(/Nothing was booked. Choose another card, or pay yourself./)).toBeInViewport();
  await expect(page.getByText(/cannot be used: the official regulator does not list this HMO/)).toBeVisible();
  await expect(page.getByRole('radio', { name: /Sample Health HMO/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Book this time' })).toBeDisabled();
  expect(await axeViolations(page)).toEqual([]);
});
