import { expect, test } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer } from './helpers';
import { type Data, type Schema } from '../testing/contract';

/** The doctor's appointments, read only. The API is mocked; synthetic data only. */
const reply = <T = never,>(data: NoInfer<T>, next: string | null = null) => answer<T>(data, 200, { next_cursor: next });

/** Noon in Manila, `days` from today. */
const at = (days: number, time: string) => `${new Date(Date.now() + 8 * 3600_000 + days * 86400_000).toISOString().slice(0, 10)}T${time}:00+08:00`;

const appointment = (id: string, days: number, over: Partial<Schema<'AppointmentResource'>> = {}): Schema<'AppointmentResource'> => ({
  id, reference_code: `MC-TEST-${id}`, status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: at(days, '12:00'), ends_at: at(days, '12:20'), timezone: 'Asia/Manila',
  patient: { id: 'p1', first_name: 'Pat', last_name: `Sample ${id}` }, doctor: { id: 'doc1', display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 's1', name: 'Consultation' },
  payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, ...over,
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('a week of appointments, more pages, the next week and a way back', async ({ page }) => {
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      const asked: URL[] = [];
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) => {
        const url = new URL(route.request().url());
        asked.push(url);
        if (Date.parse(url.searchParams.get('from')!) > Date.now() + 86400_000) return route.fulfill(reply<Data<'/appointments'>>([]));
        return route.fulfill(url.searchParams.get('cursor') ? reply<Data<'/appointments'>>([appointment('2', 1)]) : reply<Data<'/appointments'>>([appointment('1', 0)], 'c2'));
      });
      await page.goto('/doctor');
      await page.getByRole('button', { name: 'My appointments' }).click({ timeout: 45_000 });
      await expect(page.getByText('Pat Sample 1 · Consultation')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('12:00 PM – 12:20 PM')).toBeVisible();
      expect(asked[0].searchParams.get('as')).toBe('doctor');
      await page.getByRole('button', { name: 'Show more' }).click();
      await expect(page.getByText('Pat Sample 2 · Consultation')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);

      await page.getByRole('button', { name: 'Later week' }).click();
      await expect(page.getByText('No appointments in these seven days.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'This week' }).click();
      await expect(page.getByText('Pat Sample 1 · Consultation')).toBeVisible();
    });

    test('expired holds are left out, cancelled visits are apart, the list is read again, and a refusal hides names', async ({ page }) => {
      await page.clock.install();
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      let status: Schema<'AppointmentResource'>['status'] = 'CONFIRMED';
      let refused = false;
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) =>
        route.fulfill(
          refused
            ? { status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'FORBIDDEN', message: 'You cannot see this.', errors: {} }) }
            : reply<Data<'/appointments'>>([appointment('1', 0, { status }), appointment('2', 0, { status: 'CANCELLED' }), appointment('3', 0, { status: 'EXPIRED' })]),
        ),
      );
      await page.goto('/doctor/appointments');
      await expect(page.getByText('Pat Sample 1 · Consultation')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
      await expect(page.getByText('Pat Sample 2 · Consultation')).toBeVisible();
      await expect(page.getByText('Pat Sample 3 · Consultation')).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);

      // The desk checks the patient in: no live notice is sent for that.
      status = 'CHECKED_IN';
      await page.clock.runFor(61_000);
      await expect(page.getByText(/Santos Family Clinic, Makati branch · Checked in/)).toBeVisible();

      refused = true;
      await page.clock.runFor(61_000);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/Pat Sample/)).toHaveCount(0);
    });

    test('loading, then an error with a retry, then offline', async ({ page, context }) => {
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      let fail = true;
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(/\/api\/v1\/appointments\?.*$/, async (route) => {
        await held;
        return route.fulfill(fail ? { status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'FORBIDDEN', message: 'You cannot see this.', errors: {} }) } : reply<Data<'/appointments'>>([appointment('1', 0)]));
      });
      await page.goto('/doctor/appointments');
      await expect(page.getByText('Loading appointments')).toBeVisible({ timeout: 45_000 });
      release();
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 });
      expect(await axeViolations(page)).toEqual([]);
      fail = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('Pat Sample 1 · Consultation')).toBeVisible();
      await context.setOffline(true);
      await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
    });

    test('the week and "today" are cut at Manila midnight, and no money or payer is shown', async ({ page }) => {
      // 23:59 on 23 December in Manila.
      await page.clock.install({ time: new Date('2026-12-23T15:59:00Z') });
      await mockApi(page, { signedIn: true, doctor: 'VERIFIED' });
      const asked: (string | null)[][] = [];
      await page.route(/\/api\/v1\/appointments\?.*$/, (route) => {
        const url = new URL(route.request().url());
        // The waiting requests are a second read, with no week in it (booking fees increment 19).
        if (url.searchParams.get('status')) return route.fulfill(reply<Data<'/appointments'>>([]));
        asked.push([url.searchParams.get('from'), url.searchParams.get('to')]);
        const visit = appointment('1', 0, { starts_at: '2026-12-24T07:30:00+08:00', ends_at: '2026-12-24T07:50:00+08:00', payer_type: 'HMO', refund_eligibility: 'FULL', status: 'CANCELLED', cancellation_reason: 'Synthetic reason' });
        return route.fulfill(reply<Data<'/appointments'>>([visit]));
      });
      await page.goto('/doctor/appointments');
      await expect(page.getByText('Pat Sample 1 · Consultation')).toBeVisible({ timeout: 45_000 });
      expect(asked[0]).toEqual(['2026-12-23T00:00:00+08:00', '2026-12-30T00:00:00+08:00']);
      await expect(page.getByText('23 December 2026 to 29 December 2026 (Philippine time)')).toBeVisible();
      await expect(page.getByText(/650|₱|PHP|HMO|refund|self.pay|paid|Synthetic reason/i)).toHaveCount(0);

      // 00:01 on 24 December in Manila.
      await page.clock.runFor(121_000);
      await expect(page.getByText('24 December 2026 to 30 December 2026 (Philippine time)')).toBeVisible();
      await expect.poll(() => asked.at(-1)).toEqual(['2026-12-24T00:00:00+08:00', '2026-12-31T00:00:00+08:00']);
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
