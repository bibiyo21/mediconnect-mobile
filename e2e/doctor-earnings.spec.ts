import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer } from './helpers';
import type { Data, Schema } from '../testing/contract';

/** Doctor earnings and payouts, read only (6M-6). Synthetic data only. */
const ok = <T = never,>(data: NoInfer<T>, meta: object = {}) => answer<T>(data, 200, meta);
const payout = (id: string, amount: number, status: Schema<'PayoutResource'>['status']): Schema<'PayoutResource'> => ({
  id, doctor_profile_id: 'doc1', doctor_name: 'Dr. Ana Reyes', amount: { amount, currency: 'PHP' }, status, account: { method: 'BANK', bank_code: 'TEST', account_name: 'Synthetic Doctor', last4: '0000', masked_number: '•••• 0000', status: 'ACTIVE', verification_status: 'VERIFIED' },
  created_by: null, created_at: '2026-12-01T02:00:00Z', approved_by: null, approved_at: null, approval_note: null, paid_at: status === 'PAID' ? '2026-12-03T02:00:00Z' : null, bank_reference: status === 'PAID' ? 'REF-000001' : null, cancelled_at: null, cancel_reason: null, can_approve: false,
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('a doctor reaches the earnings from the profile and pages the payouts', async ({ page }) => {
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      await page.route('**/api/v1/doctors/me/earnings', (route) => route.fulfill(ok<Data<'/doctors/me/earnings'>>({ withdrawable: { amount: 1250000, currency: 'PHP', completed: 1250000, kept: 0 }, on_hold: { amount: 20000, currency: 'PHP' }, open_refunds: { amount: 65000, currency: 'PHP' }, minimum_amount: { amount: 50000, currency: 'PHP' }, hold_days_after_completion: 3, account: null })));
      await page.route(/\/api\/v1\/doctors\/me\/payouts(\?.*)?$/, (route) => {
        const at = Number(new URL(route.request().url()).searchParams.get('page') ?? 1);
        return route.fulfill(ok<Data<'/doctors/me/payouts'>>([at === 1 ? payout('p1', 200000, 'PAID') : payout('p2', 90000, 'DRAFT')], { page: at, per_page: 20, total: 2, last_page: 2 }));
      });
      await page.goto('/doctor');
      await page.getByRole('button', { name: 'Earnings and payouts' }).click({ timeout: 45_000 });
      await expect(page.getByText('₱12,500.00')).toBeVisible();
      await expect(page.getByText(/^Not ready yet: ₱200.00/)).toBeVisible();
      await expect(page.getByText(/^Held for open refunds: ₱650.00/)).toBeVisible();
      await expect(page.getByText(/No payout account is set up yet/)).toBeVisible();
      await expect(page.getByText('Bank reference REF-000001')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Show more' }).click();
      await expect(page.getByText('Being prepared', { exact: true })).toBeVisible();
    });

    test('a failed read offers a retry; offline says so', async ({ page, context }) => {
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      let broken = true;
      const answer = <T = never,>(data: NoInfer<T>) => (broken ? { status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'SERVER_ERROR', message: 'x', errors: {} }) } : ok<T>(data, { page: 1, per_page: 20, total: 0, last_page: 1 }));
      await page.route('**/api/v1/doctors/me/earnings', (route) => route.fulfill(answer<Data<'/doctors/me/earnings'>>({ withdrawable: { amount: 0, currency: 'PHP', completed: 0, kept: 0 }, on_hold: { amount: 0, currency: 'PHP' }, open_refunds: { amount: 0, currency: 'PHP' }, minimum_amount: { amount: 50000, currency: 'PHP' }, hold_days_after_completion: 3, account: null })));
      await page.route(/\/api\/v1\/doctors\/me\/payouts(\?.*)?$/, (route) => route.fulfill(answer<Data<'/doctors/me/payouts'>>([])));
      await page.goto('/doctor/earnings');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 });
      expect(await axeViolations(page)).toEqual([]);
      broken = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('You have no payouts yet.')).toBeVisible();
      await context.setOffline(true);
      await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
