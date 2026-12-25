import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import type { Data, Schema } from '../testing/contract';

/** Moving a visit and answering a proposed time (6M-3). The API is mocked; synthetic data only. */
const reply = <T = never,>(data: NoInfer<T>) => answer<T>(data);
const refuse = (status: number, code: string, reason?: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code, reason_code: reason, message: 'Refused.', errors: {} }) });

const NEW_TIME = '2030-01-16T02:00:00Z';
const PROPOSED = '2030-01-17T02:00:00Z';
const detail = (over: Partial<Data<'/appointments/{id}'>> = {}): Data<'/appointments/{id}'> => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Lia', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 's1', name: 'Consultation' },
  payer_type: 'HMO', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, history: [], allowed_actions: ['cancel', 'reschedule'], reschedule_proposal: null, doctor_service_mode_id: 'm1',
  cancellation_preview: { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null },
  coverage: { id: 'cov1', status: 'PENDING', loa_required: null, checked_at: null, self_pay_consented: false, blocking_reason: null }, clinic_payment: null, ...over,
});
const time: Schema<'AvailabilitySlotResource'> = { slot_id: 'new', starts_at: NEW_TIME, ends_at: '2030-01-16T02:20:00Z', local_date: '2030-01-16', timezone: 'Asia/Manila', clinic_location_id: 'loc1', doctor_service_id: 's1', service_name: 'Consultation', consultation_type: 'IN_PERSON', doctor_service_mode_id: 'm1' };
const hold = { reservation_id: 'r1', slot_id: 'new', starts_at: NEW_TIME, ends_at: time.ends_at, expires_at: '2030-01-10T00:10:00Z' };

type Sent = { method: string; path: string; key: string | undefined };

async function mockMove(page: Page, { first = {}, move }: { first?: Partial<Data<'/appointments/{id}'>>; move?: (route: Route) => unknown } = {}) {
  const sent: Sent[] = [];
  let current = detail(first);
  await mockApi(page, { signedIn: true });
  const record = (route: Route) => {
    const r = route.request();
    sent.push({ method: r.method(), path: new URL(r.url()).pathname.replace('/api/v1', ''), key: r.headers()['idempotency-key'] });
  };
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(current)));
  await page.route(/\/doctors\/d1\/availability/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/availability'>>([time])));
  await page.route(/\/availability\/holds(\/r1)?$/, (route) => {
    record(route);
    return route.fulfill(route.request().method() === 'DELETE' ? reply<Data<'/availability/holds/{reservationId}', 'delete'>>({ reservation_id: 'r1', status: 'RELEASED' }) : reply<Data<'/availability/holds', 'post'>>(hold));
  });
  await page.route(/\/appointments\/ap1\/reschedule$/, (route) => {
    record(route);
    if (move) return move(route);
    current = detail({ ...first, starts_at: NEW_TIME });
    return route.fulfill(reply<Data<'/appointments/{id}/reschedule', 'post'>>(current));
  });
  await page.route(/\/reschedule-proposals\/pr1\/(accept|decline)$/, (route) => {
    record(route);
    const accept = route.request().url().endsWith('accept');
    current = detail({ starts_at: accept ? PROPOSED : current.starts_at, reschedule_proposal: null, allowed_actions: ['cancel'] });
    return route.fulfill(reply<Data<'/appointments/{id}/reschedule-proposals/{proposalId}/accept', 'post'>>(current));
  });
  return sent;
}

const holdNewTime = async (page: Page) => {
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Move visit' }).click({ timeout: 45_000 });
  await page.getByRole('radio', { name: '10:00 AM' }).click();
  await page.getByRole('button', { name: 'Hold this time' }).click();
  await expect(page.getByText('Check the new time')).toBeVisible();
};

const offer: Partial<Data<'/appointments/{id}'>> = {
  allowed_actions: ['cancel', 'accept_reschedule', 'decline_reschedule'],
  reschedule_proposal: { id: 'pr1', proposed_by: 'DOCTOR', starts_at: PROPOSED, ends_at: '2030-01-17T02:20:00Z', expires_at: '2030-01-12T02:00:00Z', free_cancel_until_if_accepted: null },
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('move a visit: pick, hold, confirm', async ({ page }) => {
      const sent = await mockMove(page);
      await page.goto('/appointments/ap1');
      await page.getByRole('button', { name: 'Move visit' }).click({ timeout: 45_000 });
      await expect(page.getByText(/The clinic is asked to check your HMO coverage again/)).toBeVisible();
      await page.getByRole('radio', { name: '10:00 AM' }).click();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Hold this time' }).click();
      await expect(page.getByText('Check the new time')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Confirm new time' }).click();
      await expect(page.getByText('Your visit was moved to 16 January 2030, 10:00 AM (Philippine time).')).toBeInViewport();
      await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /availability/holds', 'POST /appointments/ap1/reschedule']);
      expect(sent.every((s) => Boolean(s.key))).toBe(true);
    });

    test('accept a proposed time', async ({ page }) => {
      const sent = await mockMove(page, { first: offer });
      await page.goto('/appointments/ap1');
      await page.getByRole('button', { name: 'Accept new time', exact: true }).click({ timeout: 45_000 });
      await expect(page.getByText('Accept this new time?')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Yes, accept new time' }).click();
      await expect(page.getByText('Your visit was moved to 17 January 2030, 10:00 AM (Philippine time).')).toBeInViewport();
      expect(sent).toHaveLength(1);
    });
  });
}

test('decline a proposed time', async ({ page }) => {
  const sent = await mockMove(page, { first: offer });
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Decline', exact: true }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Yes, decline it' }).click();
  await expect(page.getByText('You declined the new time. Your visit has not changed.')).toBeInViewport();
  expect(sent[0].path).toBe('/appointments/ap1/reschedule-proposals/pr1/decline');
});

test('an unanswered move is retried with the same key, and leaving releases the hold', async ({ page, context }) => {
  const sent = await mockMove(page, { move: (route) => route.abort() });
  await holdNewTime(page);
  await page.getByRole('button', { name: 'Confirm new time' }).click();
  await expect(page.getByText(/We do not know whether your visit was moved/)).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Choose another time' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Confirm new time' }).click();
  await expect.poll(() => sent.filter((s) => s.path.endsWith('/reschedule')).length).toBe(2);
  const [a, b] = sent.filter((s) => s.path.endsWith('/reschedule'));
  expect(b.key).toBe(a.key);
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Confirm new time' })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Keep current time' }).click();
  await expect(page.getByText('The new time was released. Your earlier request did not move this visit.')).toBeInViewport();
  expect(sent.at(-1)?.method).toBe('DELETE');
});

test('a refused move says why beside the button; no times is said', async ({ page }) => {
  await mockMove(page, { move: (route) => route.fulfill(refuse(409, 'INVALID_STATE_TRANSITION', 'reschedule_window_closed')) });
  await holdNewTime(page);
  await page.getByRole('button', { name: 'Confirm new time' }).click();
  await expect(page.getByText(/too close to the visit/)).toBeInViewport();
  await page.route(/\/doctors\/d1\/availability/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/availability'>>([])));
  await page.getByRole('button', { name: 'Move visit' }).click();
  await expect(page.getByText(/No other times are listed/)).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});

test('an accept whose check loses the connection is never sent later', async ({ page, context }) => {
  const sent = await mockMove(page, { first: offer });
  await page.goto('/appointments/ap1');
  await page.getByRole('button', { name: 'Accept new time', exact: true }).click({ timeout: 45_000 });
  await expect(page.getByText('Accept this new time?')).toBeVisible();
  // Opened from a link there is nothing behind, so the visit screen has its own way Home.
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  await page.route(/\/api\/v1\/appointments\/ap1$/, async (route) => {
    await context.setOffline(true);
    await route.abort();
  });
  await page.getByRole('button', { name: 'Yes, accept new time' }).click();
  await expect(page.getByText('We could not check the proposed time, so nothing was sent. Try again.')).toBeInViewport();
  expect(await axeViolations(page)).toEqual([]);
  await page.unroute(/\/api\/v1\/appointments\/ap1$/);
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(detail(offer))));
  const reread = page.waitForRequest(/\/api\/v1\/appointments\/ap1$/);
  await context.setOffline(false);
  await reread;
  await page.waitForTimeout(1000);
  expect(sent).toHaveLength(0);
});
