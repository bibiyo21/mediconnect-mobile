/** Paid requests that wait for the clinic, ended requests and waived fees. The API is mocked; synthetic data only. */
import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, patientProfile, refused } from './helpers';
import { anAppointment, aPayment, someTerms, type Data } from '../testing/contract';

const DOCTOR = '01a1ed01-0000-7000-8000-00000000d001';
const HOLD = '01a1ee01-0000-7000-8000-00000000b001';
const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const php = (amount: number) => ({ amount, currency: 'PHP' });

const visit = (over: Parameters<typeof anAppointment>[0]) => anAppointment({
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: DOCTOR, display_name: 'Dr. Ana Reyes' },
  fee: php(65000), due_at_clinic: php(45000), paid_online: php(20000), due_online: php(0), ...over,
});
const received = (over: Parameters<typeof aPayment>[0]) => aPayment({ status: 'PAID', amount: php(20000), paid_at: '2030-01-10T00:00:00Z', ...over });

async function open(page: Page, v: Data<'/appointments/{id}'>, payment: ReturnType<typeof aPayment> | null) {
  await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(v)));
  await page.route(/\/api\/v1\/appointments\/ap1\/payment$/, (route) => route.fulfill(payment ? reply<Data<'/appointments/{id}/payment'>>(payment) : refused(404, 'NOT_FOUND', 'Not found.')));
  await page.goto('/appointments/ap1');
  await expect(page.getByText(`Reference ${v.reference_code}`, { exact: true })).toBeVisible({ timeout: 45_000 });
}

const check = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode, 320 px`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 320, height: 700 } });
    test.beforeEach(({ page }) => mockApi(page, { signedIn: true }));

    test('a paid request waits, and the cancel question says all of it returns', async ({ page }) => {
      await open(
        page,
        visit({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', allowed_actions: ['cancel'], cancellation_preview: { refund_eligibility: 'FULL', refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z', refund_by_itself: true } }),
        received({ appointment_status: 'PENDING_CONFIRMATION' }),
      );
      await expect(page.getByText(/^We received your payment\. Your visit is not confirmed yet\./)).toBeVisible();
      await expect(page.getByRole('button', { name: /Continue to pay/ })).toHaveCount(0);
      await check(page);
      await page.getByRole('button', { name: 'Cancel visit' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText('Cancelling returns all the money you paid: ₱200.00.')).toBeVisible();
      await expect(page.getByText(/Staff must approve/)).toHaveCount(0);
      await check(page);
    });

    test('a declined paid request says what the refund record says', async ({ page }) => {
      await open(
        page,
        visit({ status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED', due_at_clinic: php(0) }),
        received({ appointment_status: 'CANCELLED', refund: { status: 'SUCCEEDED', reason_code: 'BOOKING_NOT_APPROVED', amount: php(20000) } }),
      );
      await expect(page.getByText('The clinic declined this request. You do not have a visit. The money you paid was returned.')).toBeVisible();
      await expect(page.getByLabel('Status: Declined by the clinic')).toBeVisible();
      await check(page);
    });

    test('an unpaid visit at a clinic that approves by hand, opened on its own', async ({ page }) => {
      await open(page, visit({ status: 'PENDING_PAYMENT', approval_mode: 'MANUAL', allowed_actions: ['pay'], hold_expires_at: new Date(Date.now() + 600_000).toISOString(), paid_online: php(0), due_online: php(20000) }), null);
      await expect(page.getByText(/After you pay, the clinic must still approve your request\./)).toBeVisible();
      await expect(page.getByText('To send your request to the clinic, pay ₱200.00.')).toBeVisible();
      await check(page);
    });

    test('the clinic approves while the cancel question is open: nothing is cancelled, then asked again', async ({ page }) => {
      const preview = { refund_eligibility: 'FULL' as const, refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z' };
      const waiting = visit({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', allowed_actions: ['cancel'], cancellation_preview: { ...preview, refund_by_itself: true } });
      const sent: unknown[] = [];
      const keys: (string | undefined)[] = [];
      await open(page, waiting, received({ appointment_status: 'PENDING_CONFIRMATION' }));
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(sent.length ? visit({ status: 'CONFIRMED', allowed_actions: ['cancel'], cancellation_preview: preview }) : waiting)));
      await page.route(/\/api\/v1\/appointments\/ap1\/cancel$/, (route) => {
        sent.push(route.request().postDataJSON());
        keys.push(route.request().headers()['idempotency-key']);
        return route.fulfill(sent.length === 1 ? { status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'INVALID_STATE_TRANSITION', reason_code: 'refund_changed', message: 'Changed.', errors: {} }) } : reply<Data<'/appointments/{id}/cancel', 'post'>>(waiting));
      });
      await page.getByRole('button', { name: 'Cancel visit' }).click();
      await expect(page.getByText('Cancelling returns all the money you paid: ₱200.00.')).toBeVisible();
      await page.getByRole('radio', { name: 'Another reason' }).click();
      await page.getByRole('button', { name: 'Yes, cancel it' }).click();
      await expect(page.getByText(/nothing was cancelled/)).toBeVisible();
      await expect(page.getByText(/Staff must approve/)).toBeVisible();
      await expect(page.getByText(/returns all the money you paid:/)).toHaveCount(0);
      await check(page);
      await page.getByRole('button', { name: 'Yes, cancel it' }).click();
      await expect.poll(() => sent.length).toBe(2);
      expect(sent).toEqual([
        { reason: 'OTHER', expected_refund_eligibility: 'FULL', expected_refund_by_itself: true },
        { reason: 'OTHER', expected_refund_eligibility: 'FULL', expected_refund_by_itself: false },
      ]);
      expect(keys[1]).not.toBe(keys[0]);
    });

    test('a fee waived by staff has its line', async ({ page }) => {
      await open(page, visit({ reservation_fee_waived_by_clinic: true, due_at_clinic: php(65000), paid_online: undefined, due_online: undefined }), null);
      await expect(page.getByText('The clinic waived the reservation fee. You pay at the clinic.')).toBeVisible();
      await check(page);
    });

    test('payments recorded at the clinic on a completed visit', async ({ page }) => {
      const desk = (id: string, amount_collected: number, method: 'CASH' | 'BANK_TRANSFER') => ({ id, amount_collected, currency: 'PHP', method, recorded_at: '2030-01-15T03:00:00Z' });
      await open(page, visit({ status: 'COMPLETED', paid_online: undefined, due_online: undefined, paid_at_clinic: php(30000), due_at_clinic: php(35000), desk_payments: [desk('d1', 20000, 'CASH'), desk('d2', 10000, 'BANK_TRANSFER')] }), null);
      await expect(page.getByLabel('Still to pay at the clinic: ₱350.00')).toBeVisible();
      await expect(page.getByText('15 January 2030 · Bank transfer · ₱100.00')).toBeVisible();
      await expect(page.getByText(/This is not an official receipt\./)).toBeVisible();
      await check(page);
    });

    test('update_required: the new terms are shown and nothing is booked until the person chooses', async ({ page }) => {
      let reads = 0;
      let sent = 0;
      await page.route(/\/availability\/holds$/, (route) => route.fulfill(reply<Data<'/availability/holds', 'post'>>({ reservation_id: HOLD, slot_id: 'x', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', expires_at: new Date(Date.now() + 600_000).toISOString() }, 201)));
      // No terms at first: the clinic set its rules after the time was held.
      await page.route(/\/availability\/holds\/[^/]+\/terms(\?.*)?$/, (route) => route.fulfill(reads++ === 0 ? refused(404, 'NOT_FOUND', 'Not found.') : reply<Data<'/availability/holds/{reservationId}/terms'>>(someTerms({ reservation_id: HOLD }))));
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>([])));
      await page.route(/\/api\/v1\/appointments$/, (route) => {
        if (route.request().method() === 'GET') return route.fulfill(reply<Data<'/appointments'>>([]));
        sent++;
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'INVALID_STATE_TRANSITION', reason_code: 'update_required', message: 'Update.', errors: {} }) });
      });
      await page.goto(`/directory/book/${DOCTOR}`);
      await page.getByRole('radio', { name: '9:00 AM' }).click({ timeout: 45_000 });
      await page.getByRole('button', { name: 'Hold this time' }).click();
      await page.getByRole('button', { name: 'Reserve this time' }).click();
      await expect(page.getByText('The price or rules changed, so nothing was booked. Check the changes, then try again.')).toBeVisible();
      await expect(page.getByRole('radio', { name: /Pay everything online/ })).toBeVisible();
      await check(page);
      expect(sent).toBe(1);
    });

    test('paid online at a clinic that approves by hand: before booking, unpaid, then no longer payable', async ({ page }) => {
      const byHand = someTerms({
        reservation_id: HOLD, approval_mode: 'MANUAL',
        payment_options: [
          { choice: 'RESERVATION_FEE', online_due: php(20000), at_clinic_due: php(45000), approval_mode: 'MANUAL' },
          { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0), approval_mode: 'MANUAL' },
        ],
      });
      const unpaid = visit({ status: 'PENDING_PAYMENT', approval_mode: 'MANUAL', allowed_actions: [], pay_blocked_reason: 'approval_time_passed', hold_expires_at: new Date(Date.now() + 600_000).toISOString(), paid_online: php(0), due_online: php(20000) });
      await page.route(/\/availability\/holds$/, (route) => route.fulfill(reply<Data<'/availability/holds', 'post'>>({ reservation_id: HOLD, slot_id: 'x', starts_at: unpaid.starts_at, ends_at: unpaid.ends_at, expires_at: unpaid.hold_expires_at! }, 201)));
      await page.route(/\/availability\/holds\/[^/]+\/terms(\?.*)?$/, (route) => route.fulfill(reply<Data<'/availability/holds/{reservationId}/terms'>>(byHand)));
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) => route.fulfill(reply<Data<'/appointments'>>([])));
      await page.route(/\/api\/v1\/appointments$/, (route) => route.fulfill(route.request().method() === 'GET' ? reply<Data<'/appointments'>>([]) : reply<Data<'/appointments', 'post'>>(unpaid, 201)));
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(unpaid)));
      await page.route(/\/api\/v1\/appointments\/ap1\/payment$/, (route) => route.fulfill(refused(404, 'NOT_FOUND', 'Not found.')));

      await page.goto(`/directory/book/${DOCTOR}`);
      await page.getByRole('radio', { name: '9:00 AM' }).click({ timeout: 45_000 });
      await page.getByRole('button', { name: 'Hold this time' }).click();
      await expect(page.getByText(/^First you pay online\./)).toBeVisible();
      await expect(page.getByText(/^If you cancel before the clinic answers, all the money you paid is returned\./)).toBeVisible();
      await check(page);
      await page.getByRole('radio', { name: /Pay the reservation fee:/ }).click();
      await page.getByRole('button', { name: 'Reserve this time' }).click();
      // The server offers no payment: said at once, with no "Pay".
      await expect(page.getByText('It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
      await check(page);
      // The visit page, in the same session.
      await page.getByRole('button', { name: 'View this visit' }).click();
      await expect(page.getByText('It is too late for the clinic to answer before this visit, so it can no longer be paid for. Book another time.')).toHaveCount(1);
      await check(page);
    });
  });
}
