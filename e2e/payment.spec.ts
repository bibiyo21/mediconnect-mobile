import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import type { Data, Schema } from '../testing/contract';

/** Paying for a self-pay visit (6M-4). The API and the provider page are mocked; synthetic data only, fake gateway only. */
const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const refuse = (status: number, code: string, reason?: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code, reason_code: reason, message: 'Refused.', errors: {} }) });

const later = () => new Date(Date.now() + 600_000).toISOString();
const PAY_PAGE = 'https://fake-gateway.invalid/checkout/fake_pay_1';
const detail = (over: Partial<Data<'/appointments/{id}'>> = {}): Data<'/appointments/{id}'> => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'PENDING_PAYMENT', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 's1', name: 'Consultation' },
  payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: later(), cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, history: [], allowed_actions: ['pay'], reschedule_proposal: null,
  doctor_service_mode_id: 'm1', cancellation_preview: null, coverage: null, clinic_payment: null, ...over,
});
const payment = (over: Partial<Schema<'PaymentResource'>> = {}): Schema<'PaymentResource'> => ({
  id: 'p1', payable_type: 'APPOINTMENT', payable_id: 'ap1', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, status: 'PENDING', appointment_status: 'PENDING_PAYMENT',
  expires_at: later(), paid_at: null, under_review: false, can_start_payment: false, cancel_requested: false, next_action: { type: 'REDIRECT', url: PAY_PAGE }, refund: null, ...over,
});

interface State {
  visit: ReturnType<typeof detail>;
  payment: ReturnType<typeof payment> | null;
  /** Answers POST /payments instead of starting one. */
  start?: (route: Route) => unknown;
  sent: { key: string | undefined; body: unknown }[];
}

async function mockPay(page: Page, over: Partial<State> = {}): Promise<State> {
  const state: State = { visit: detail(), payment: null, sent: [], ...over };
  await mockApi(page, { signedIn: true });
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(state.visit)));
  await page.route(/\/api\/v1\/appointments\/ap1\/payment$/, (route) => route.fulfill(state.payment ? reply<Data<'/appointments/{id}/payment'>>(state.payment) : refuse(404, 'NOT_FOUND')));
  await page.route(/\/api\/v1\/payments$/, (route) => {
    const r = route.request();
    state.sent.push({ key: r.headers()['idempotency-key'], body: r.postDataJSON() });
    if (state.start) return state.start(route);
    state.payment = payment();
    return route.fulfill(reply<Data<'/payments', 'post'>>(state.payment!, 201));
  });
  await page.context().route('https://fake-gateway.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Fake provider</title>' }));
  return state;
}

const open = async (page: Page) => {
  await page.goto('/appointments/ap1');
  await expect(page.getByText('Reference MC-TEST-0001', { exact: true })).toBeVisible({ timeout: 45_000 });
};
const check = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('pay a waiting visit: confirmed only after the server says so', async ({ page }) => {
      const state = await mockPay(page);
      await open(page);
      await expect(page.getByText('Amount: ₱650.00')).toBeVisible();
      await expect(page.getByText(/Time left to pay: about \d+:\d\d/)).toBeVisible();
      await check(page);
      await page.getByRole('button', { name: 'Continue to pay ₱650.00' }).click();
      await expect(page.getByText('Choose how to pay.')).toBeVisible();
      expect(state.sent).toHaveLength(0);
      await expect(page.getByText('To change the method after you start, cancel that payment first.')).toBeVisible();
      await page.getByRole('radio', { name: 'GCash' }).click();
      await page.getByRole('button', { name: 'Continue to pay ₱650.00' }).click();
      await expect(page.getByText('Your GCash payment of ₱650.00 is not confirmed yet.')).toBeVisible();
      // The pressed button is gone: focus is on what became of it, not back at the top.
      await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toContain('is not confirmed yet');
      await check(page);

      const provider = page.context().waitForEvent('page');
      await page.getByRole('button', { name: 'Open payment page' }).click();
      const tab = await provider;
      expect(await tab.evaluate(() => window.opener === null)).toBe(true);
      await tab.close();
      // Back without paying: nothing is claimed.
      await expect(page.getByText('Your GCash payment of ₱650.00 is not confirmed yet.')).toBeVisible();

      state.payment = payment({ status: 'PAID', appointment_status: 'CONFIRMED', next_action: null as never });
      state.visit = detail({ status: 'CONFIRMED', allowed_actions: [], hold_expires_at: null });
      await page.getByRole('button', { name: 'Check payment status' }).click();
      await expect(page.getByText(/Your visit is confirmed\./)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open payment page' })).toHaveCount(0);
      await check(page);
      expect(state.sent.map((s) => s.body)).toEqual([{ payable_type: 'APPOINTMENT', payable_id: 'ap1', method: 'GCASH', client: 'WEB' }]);
    });

    test('a cancelled visit says where its refund stands', async ({ page }) => {
      await mockPay(page, {
        visit: detail({ status: 'CANCELLED', cancelled_by_party: 'PATIENT', allowed_actions: [], hold_expires_at: null }),
        payment: payment({ status: 'PAID', appointment_status: 'CANCELLED', next_action: null as never, refund: { status: 'REQUESTED', reason_code: 'PATIENT_CANCELLATION', amount: { amount: 65000, currency: 'PHP' } } as never }),
      });
      await open(page);
      await expect(page.getByText(/A refund of ₱650.00 is requested and waits for staff approval/)).toBeVisible();
      await check(page);
    });
  });
}

test('an unanswered start is retried with the same key, then a failed payment can be tried again', async ({ page }) => {
  let calls = 0;
  const state = await mockPay(page);
  state.start = (route) => {
    calls++;
    if (calls === 1) return route.abort();
    state.payment = calls === 2 ? payment({ status: 'FAILED', next_action: null as never, can_start_payment: true }) : payment();
    return route.fulfill(reply<Data<'/payments', 'post'>>(state.payment!, 201));
  };
  await open(page);
  await page.getByRole('radio', { name: 'Maya' }).click();
  await page.getByRole('button', { name: 'Continue to pay ₱650.00' }).click();
  await expect(page.getByText(/We do not know whether the payment was started/)).toBeInViewport();
  await check(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('The payment did not go through. Your visit is not confirmed.')).toBeVisible();
  await check(page);
  await page.getByRole('button', { name: 'Continue to pay ₱650.00' }).click();
  await expect(page.getByRole('button', { name: 'Open payment page' })).toBeVisible();
  const [first, second, third] = state.sent;
  expect(second.key).toBe(first.key);
  expect(third.key).not.toBe(first.key);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: cancel an open payment, then pay with another method`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const state = await mockPay(page, { payment: payment() });
    const cancels: (string | undefined)[] = [];
    await page.route(/\/api\/v1\/payments\/p1\/cancel$/, (route) => {
      cancels.push(route.request().headers()['idempotency-key']);
      state.payment = payment({ status: 'CANCELLED', next_action: null as never, can_start_payment: true });
      return route.fulfill(reply<Data<'/payments/{id}/cancel', 'post'>>(state.payment!));
    });
    await open(page);
    await page.getByRole('button', { name: 'Cancel payment to use another method' }).click();
    await expect(page.getByText(/Do not cancel if you already approved it/)).toBeVisible();
    await check(page);
    await page.getByRole('button', { name: 'Yes, cancel the payment' }).click();
    await expect(page.getByText('The payment was cancelled. Your visit is not confirmed.')).toBeVisible();
    expect(cancels).toHaveLength(1);
    expect(cancels[0]).toBeTruthy();
    expect(state.sent).toHaveLength(0);
    await page.getByRole('radio', { name: 'Maya' }).click();
    await page.getByRole('button', { name: 'Continue to pay ₱650.00' }).click();
    await expect.poll(() => state.sent.length).toBe(1);
    expect(state.sent[0].body).toMatchObject({ method: 'MAYA', client: 'WEB' });
  });

  test(`${scheme}: a payment under review offers no second payment`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockPay(page, { visit: detail({ allowed_actions: [] }), payment: payment({ status: 'FAILED', under_review: true, next_action: null as never }) });
    await open(page);
    await expect(page.getByText('We received a payment that does not match the amount. Our finance team is checking it. Do not pay again. Your visit is not confirmed.')).toBeVisible();
    await expect(page.getByText(/until it is paid|Pay below/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Continue to pay/ })).toHaveCount(0);
    await check(page);
  });

  test(`${scheme}: the page the provider returns to shows the latest payment and claims nothing more`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const state = await mockPay(page, { payment: payment() });
    await page.route(/\/api\/v1\/payments\/latest$/, (route) => route.fulfill(state.payment ? reply<Data<'/payments/latest'>>(state.payment) : refuse(404, 'NOT_FOUND')));
    await page.route(/\/api\/v1\/appointments(\?.*)?$/, (route) => route.fulfill(reply<Data<'/appointments'>>([])));
    await page.goto('/payments/return?status=paid');
    await expect(page.getByText(/does not confirm a payment/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Your GCash payment of ₱650.00 is not confirmed yet. If you have paid, do not pay again.')).toBeVisible();
    await expect(page.getByText('Dr. Ana Reyes · Consultation')).toBeVisible();
    await check(page);

    state.payment = payment({ status: 'PAID', next_action: null as never, refund: { status: 'PROCESSING', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 65000, currency: 'PHP' } } as never });
    await page.getByRole('button', { name: 'Check payment status' }).click();
    await expect(page.getByText(/This payment had been cancelled\. It is being returned in full\. Your visit is not confirmed\./)).toBeVisible();
    await check(page);

    state.payment = null;
    await page.getByRole('button', { name: 'Check payment status' }).click();
    await expect(page.getByText(/We found no payment\./)).toBeVisible();
    await check(page);
    await page.getByRole('button', { name: 'See my visits' }).click();
    await expect(page).toHaveURL(/\/appointments$/);
  });

  test(`${scheme}: the return page says when it cannot load`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockPay(page);
    await page.route(/\/api\/v1\/payments\/latest$/, (route) => route.fulfill(refuse(500, 'SERVER_ERROR')));
    await page.goto('/payments/return');
    await expect(page.getByText(/Do not pay again until you can see your payment/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/We found no payment/)).toHaveCount(0);
    await check(page);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: after cancelled money was returned, a new payment is offered when the server allows it`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockPay(page, { payment: payment({ status: 'REFUNDED', next_action: null as never, can_start_payment: true, refund: { status: 'SUCCEEDED', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 65000, currency: 'PHP' } } as never }) });
    await open(page);
    await expect(page.getByText(/It was returned in full.*Your visit is not confirmed\./)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue to pay ₱650.00' })).toBeVisible();
    await check(page);
  });

  test(`${scheme}: a cancel with no answer holds back the payment page until the patient goes on`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const state = await mockPay(page, { payment: payment() });
    await page.route(/\/api\/v1\/payments\/p1\/cancel$/, (route) => {
      // The server records the request; its answer is lost.
      state.payment = payment({ cancel_requested: true, next_action: null as never });
      return route.abort();
    });
    await open(page);
    await page.getByRole('button', { name: 'Cancel payment to use another method' }).click();
    await page.getByRole('button', { name: 'Yes, cancel the payment' }).click();
    await expect(page.getByText(/money paid for it may be returned/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open payment page' })).toHaveCount(0);
    await check(page);
    // A reload keeps nothing in the app: the words come from the server.
    await page.reload();
    await expect(page.getByText(/You asked to cancel this payment/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Open payment page' })).toHaveCount(0);
    await check(page);
    await page.getByRole('button', { name: 'Continue with this payment' }).click();
    await expect(page.getByRole('button', { name: 'Open payment page' })).toBeVisible();
    await check(page);
  });
}

test('an open payment is still there after leaving and restarting', async ({ page }) => {
  await mockPay(page, { payment: payment() });
  await open(page);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open payment page' })).toBeVisible({ timeout: 45_000 });
});

test('payments switched off are said plainly', async ({ page }) => {
  await mockPay(page, { visit: detail({ allowed_actions: [] }) });
  await open(page);
  await expect(page.getByText(/Online payment is not available right now/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue to pay/ })).toHaveCount(0);
  await check(page);
});

test('an expired hold offers a new time', async ({ page }) => {
  await mockPay(page, { visit: detail({ status: 'EXPIRED', allowed_actions: [], hold_expires_at: '2020-01-01T00:00:00Z' }) });
  await open(page);
  await expect(page.getByRole('button', { name: 'Book a new time' })).toBeVisible();
  await check(page);
});

test('a failed payment read is retried, and offline cannot pay', async ({ page, context }) => {
  await mockPay(page);
  let fail = true;
  await page.route(/\/appointments\/ap1\/payment$/, (route) => route.fulfill(refuse(fail ? 500 : 404, fail ? 'SERVER_ERROR' : 'NOT_FOUND')));
  await open(page);
  await expect(page.getByText(/Do not pay again until you can see it here/)).toBeVisible({ timeout: 20_000 });
  await check(page);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Continue to pay ₱650.00' })).toBeDisabled();
});

test('a form sent offline fails at once and is not sent on reconnect', async ({ page, context }) => {
  await mockApi(page, { signedIn: true });
  // Playwright's offline switch does not stop a mocked request, so the mock drops it as a dead network would.
  let posts = 0;
  await page.route('**/api/v1/patients/me/dependents', (route) => (route.request().method() === 'POST' ? (posts++, route.abort()) : route.fallback()));
  await page.goto('/family/new');
  await page.getByLabel('First name').fill('Mia', { timeout: 45_000 });
  await page.getByLabel('Last name').fill('Reyes');
  await page.getByLabel('Date of birth').fill('2019-04-02');
  await page.getByRole('radio', { name: 'Child', exact: true }).click();
  await page.getByRole('checkbox').click();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Add family member' }).click();
  await expect(page.getByText(/We could not reach MediConnect/)).toBeInViewport();
  expect(await axeViolations(page)).toEqual([]);
  expect(posts).toBe(1);
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  expect(posts).toBe(1);
});
