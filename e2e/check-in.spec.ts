import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, patientProfile, ok as answer } from './helpers';
import type { ClinicDoctor, Data } from '../testing/contract';

/** Arriving for a visit, and the clinic's closures (6M-5). The API is mocked; synthetic data only. */
const reply = <T = never,>(data: NoInfer<T>) => answer<T>(data);

const detail = (over: Partial<Data<'/appointments/{id}'>> = {}): Data<'/appointments/{id}'> => ({
  id: 'ap1', reference_code: 'MC-TEST-0001', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: patientProfile.id, first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Ana Reyes' },
  location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' }, service: { id: 's1', name: 'Consultation' },
  payer_type: 'SELF_PAY', fee: { amount: 0, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null, refund_eligibility: null,
  needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, history: [], allowed_actions: [], reschedule_proposal: null,
  doctor_service_mode_id: 'm1', cancellation_preview: null, coverage: null, clinic_payment: null, ...over,
});

const check = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('show the reference at the desk, then see the desk’s check-in', async ({ page, context }) => {
      let current = detail();
      await mockApi(page, { signedIn: true });
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(current)));
      await page.goto('/appointments/ap1');
      await expect(page.getByText(/You cannot check in from the app/)).toBeVisible({ timeout: 45_000 });
      await check(page);

      await context.setOffline(true);
      await expect(page.getByRole('button', { name: 'Refresh check-in status' })).toBeDisabled();
      await context.setOffline(false);

      await page.getByRole('button', { name: 'Refresh check-in status' }).click();
      await expect(page.getByText('The clinic has not recorded your check-in yet.')).toBeInViewport();
      await check(page);

      current = detail({ status: 'CHECKED_IN', checked_in_at: '2030-01-15T00:50:00Z' });
      await page.getByRole('button', { name: 'Refresh check-in status' }).click();
      await expect(page.getByText(/Checked in on .* Wait for the clinic to call you/)).toBeVisible();
      await check(page);
    });

    test('a clinic page lists closures and a number to call', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      const location: Data<'/clinics/{clinicId}'>['locations'][number] = { id: 'loc1', name: 'Makati branch', address_line1: 'Mabini St', address_line2: null, barangay: 'Poblacion', city: 'Makati', province: 'Metro Manila', postal_code: null, latitude: null, longitude: null, timezone: 'Asia/Manila', phone: '02 8123 4567', hospital_name: null, operating_hours: [], services: [] };
      await page.route(/\/api\/v1\/clinics\/c9$/, (route) => route.fulfill(reply<Data<'/clinics/{clinicId}'>>({
        id: 'c9', name: 'Sample Clinic', slug: 'sample', description: null, organization_name: 'Sample Group', locations: [location],
        upcoming_closures: [
          { clinic_location_id: null, date: '2030-12-25', name: 'Christmas Day', is_closed: true, special_opens_at: null, special_closes_at: null },
          { clinic_location_id: 'hidden', date: '2030-12-28', name: 'Renovation', is_closed: true, special_opens_at: null, special_closes_at: null },
          { clinic_location_id: 'loc1', date: '2030-12-31', name: 'Year end', is_closed: false, special_opens_at: '08:00', special_closes_at: '12:00' },
        ],
      })));
      await page.route(/\/api\/v1\/clinics\/c9\/doctors$/, (route) => route.fulfill(reply<ClinicDoctor[]>([])));
      await page.goto('/directory/clinic/c9');
      await expect(page.getByText('25 December 2030 · Christmas Day · Closed')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('31 December 2030 · Year end · 08:00–12:00 (Makati branch)')).toBeVisible();
      await expect(page.getByText(/Renovation/)).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Call 02 8123 4567' }).or(page.getByRole('button', { name: 'Call 02 8123 4567' }))).toBeVisible();
      await check(page);
    });

    test('a visit whose time has passed drops the desk instructions', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route(/\/api\/v1\/appointments\/ap1$/, (route) => route.fulfill(reply<Data<'/appointments/{id}'>>(detail({ starts_at: '2020-01-15T01:00:00Z', ends_at: '2020-01-15T01:20:00Z' }))));
      await page.goto('/appointments/ap1');
      await expect(page.getByText('The time of this visit has passed. Contact the clinic.')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText(/show this reference at the desk/)).toHaveCount(0);
      await check(page);
    });
  });
}
