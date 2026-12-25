import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer } from './helpers';
import type { Data, Schema } from '../testing/contract';

/** Clinic team invitations (HAG-125). Synthetic data only. */
const ok = <T = never,>(data: NoInfer<T>, meta: object = {}) => answer<T>(data, 200, meta);
const no = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, code, message, errors: {} }) });
const invitation = (id: string, extra: Partial<Schema<'MyClinicInvitationResource'>> = {}): Schema<'MyClinicInvitationResource'> => ({
  id, clinic: { id: `c-${id}`, name: `Santos Clinic ${id}` }, location: { id: 'l1', name: 'Makati branch' }, member_role: 'CLINIC_STAFF', status: 'PENDING',
  invited_at: '2026-12-20T02:00:00Z', expires_at: '2027-01-03T02:00:00Z', ...extra,
});

async function mockInvitations(page: Page, items = [invitation('1'), invitation('2', { member_role: 'CLINIC_MANAGER', location: null })]) {
  const state = { items: [...items], sent: [] as string[] };
  await mockApi(page, { signedIn: true });
  await page.route(/\/api\/v1\/me\/clinic-invitations(\?.*)?$/, (route) => route.fulfill(ok<Data<'/me/clinic-invitations'>>(state.items, { page: 1, per_page: 25, total: state.items.length, last_page: 1 })));
  await page.route(/\/api\/v1\/me\/clinic-invitations\/[^/]+\/(accept|decline)$/, (route) => {
    const [id, verb] = new URL(route.request().url()).pathname.split('/').slice(-2);
    state.sent.push(`${verb} ${id}`);
    const found = state.items.find((i) => i.id === id)!;
    state.items = state.items.filter((i) => i.id !== id);
    return route.fulfill(ok<Data<'/me/clinic-invitations/{invitationId}/accept', 'post'>>({ ...found, status: verb === 'accept' ? 'ACCEPTED' : 'DECLINED' }));
  });
  return state;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('from the notice: see the invitation, accept one, decline one', async ({ page }) => {
      const state = await mockInvitations(page);
      await page.route(/\/api\/v1\/notifications(\?.*)?$/, (route) =>
        route.fulfill(ok<Data<'/notifications'>>([{ id: 'n1', type: 'clinics.member_invited', title: 'Clinic invitation', body: 'A clinic invited you to join its team on MediConnect. Open the app to accept or decline.', data: { invitation_id: '1' }, read_at: '2026-12-20T03:00:00Z', created_at: '2026-12-20T02:00:00Z' }], { next_cursor: null, unread_count: 0 })),
      );
      await page.goto('/notifications');
      await page.getByRole('button', { name: /^Open: Clinic invitation/ }).click({ timeout: 45_000 });
      await expect(page).toHaveURL(/\/clinic-invitations$/);
      await expect(page.getByText('Santos Clinic 1', { exact: true })).toBeVisible();
      await expect(page.getByText('Where: every location of this clinic')).toBeVisible();
      await expect(page.getByText(/two-step sign-in/)).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      const accept = page.getByRole('button', { name: 'Accept invitation: Santos Clinic 1' });
      expect((await accept.boundingBox())?.height).toBeGreaterThanOrEqual(48);

      await accept.click();
      await expect(page.getByText(/You accepted\. You are now clinic staff at Santos Clinic 1\./)).toBeVisible();
      await expect(accept).toHaveCount(0);
      await page.getByRole('button', { name: 'Decline: Santos Clinic 2' }).click();
      expect(await axeViolations(page)).toEqual([]);
      await page.getByRole('button', { name: 'Yes, decline: Santos Clinic 2' }).click();
      await expect(page.getByText('You declined the invitation from Santos Clinic 2.')).toBeVisible();
      await expect(page.getByText(/You have no open invitations/)).toBeVisible();
      expect(state.sent).toEqual(['accept 1', 'decline 2']);
      expect(await axeViolations(page)).toEqual([]);
    });

    test('reached from the account tab; error with retry, a lost answer and a closed invitation, offline', async ({ page, context }) => {
      const state = await mockInvitations(page, [invitation('1')]);
      let broken = true;
      await page.route(/\/api\/v1\/me\/clinic-invitations(\?.*)?$/, (route) => (broken ? route.fulfill(no(500, 'SERVER_ERROR', 'x')) : route.fallback()));
      let lost = true;
      await page.route('**/api/v1/me/clinic-invitations/1/accept', (route) => (lost ? route.abort() : route.fulfill(no(409, 'INVALID_STATE_TRANSITION', 'This invitation is no longer open.'))));
      await page.goto('/account');
      await page.getByRole('button', { name: 'Clinic invitations' }).click({ timeout: 45_000 });
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
      expect(await axeViolations(page)).toEqual([]);
      broken = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      const accept = page.getByRole('button', { name: 'Accept invitation: Santos Clinic 1' });
      await accept.click();
      await expect(page.getByText(/We did not get an answer, so we do not know whether the invitation from Santos Clinic 1 was accepted/)).toBeVisible();
      await expect(page.getByText(/You accepted/)).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
      lost = false;
      state.items = [];
      await accept.click();
      await expect(page.getByText('The invitation from Santos Clinic 1 is no longer open. If you accepted it earlier, you are already on the team.')).toBeVisible();
      await expect(accept).toHaveCount(0);
      await context.setOffline(true);
      await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
