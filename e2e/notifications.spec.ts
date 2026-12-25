import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, refused } from './helpers';
import type { Data, Schema } from '../testing/contract';

/** The notification inbox (6M-6). Synthetic data only. */
const ok = <T = never,>(data: NoInfer<T>, meta: object = {}) => answer<T>(data, 200, meta);
type Note = Schema<'NotificationResource'>;
const note = (id: string, extra: Partial<Note> = {}): Note => ({ id, type: 'walkins.called', title: `Your turn at the clinic ${id}`, body: 'Please go to the clinic desk now.', data: { entry_id: `e-${id}` }, read_at: null, created_at: '2026-12-22T02:00:00Z', ...extra });

async function mockInbox(page: Page, items: Note[] = [note('1'), note('2', { read_at: '2026-12-22T03:00:00Z', data: {}, type: 'rbac.role_grant_approved' })]) {
  const inbox = { items: [...items], reads: [] as string[], upTo: [] as string[] };
  const unread = () => inbox.items.filter((n) => !n.read_at).length;
  await mockApi(page, { signedIn: true });
  await page.route(/\/api\/v1\/notifications(\?.*)?$/, (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    if (cursor) return route.fulfill(ok<Data<'/notifications'>>([note('old', { read_at: '2026-12-01T00:00:00Z' })], { next_cursor: null, unread_count: unread() }));
    return route.fulfill(ok<Data<'/notifications'>>(inbox.items, { next_cursor: inbox.items.length ? 'c2' : null, unread_count: unread() }));
  });
  await page.route('**/api/v1/notifications/unread-count', (route) => route.fulfill(ok<Data<'/notifications/unread-count'>>({ unread_count: unread() })));
  await page.route(/\/api\/v1\/notifications\/[^/]+\/read(-all)?$|\/api\/v1\/notifications\/read-all$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    inbox.reads.push(path);
    const all = path.endsWith('read-all');
    if (all) inbox.upTo.push((route.request().postDataJSON() as { up_to_id: string }).up_to_id);
    inbox.items = inbox.items.map((n) => (all || path.includes(`/${n.id}/`) ? { ...n, read_at: '2026-12-22T04:00:00Z' } : n));
    return route.fulfill(all ? ok<Data<'/notifications/read-all', 'post'>>({ unread_count: 0 }) : ok<Data<'/notifications/{notificationId}/read', 'post'>>(inbox.items.find((n) => path.includes(`/${n.id}/`)) ?? inbox.items[0]));
  });
  return inbox;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('the home button shows the unread count and leads to a list that can be paged and marked read', async ({ page }) => {
      const inbox = await mockInbox(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'Notifications, 1 unread' }).click({ timeout: 45_000 });
      await expect(page.getByText('Your turn at the clinic 1')).toBeVisible();
      await expect(page.getByText('New', { exact: true })).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      const box = await page.getByRole('button', { name: 'Mark all as read' }).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);

      await page.getByRole('button', { name: 'Show more' }).click();
      await expect(page.getByText('Your turn at the clinic old')).toBeVisible();
      await page.getByRole('button', { name: 'Mark all as read' }).click();
      await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
      expect(inbox.reads).toEqual(['/api/v1/notifications/read-all']);
      // The newest notice the person had seen.
      expect(inbox.upTo).toEqual([note('1').id]);
      await page.getByRole('button', { name: 'Home' }).click();
      await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
    });

    test('Open marks it read and goes to the screen it is about', async ({ page }) => {
      const inbox = await mockInbox(page);
      await page.goto('/notifications');
      await page.getByRole('button', { name: /^Open: Your turn at the clinic 1/ }).click({ timeout: 45_000 });
      await expect(page).toHaveURL(/\/walkin\/e-1$/);
      await expect.poll(() => inbox.reads).toEqual(['/api/v1/notifications/1/read']);
    });

    test('mark as read shows at once, and a refusal puts it back', async ({ page }) => {
      await mockInbox(page);
      let refuse: () => void = () => undefined;
      const held = new Promise<void>((done) => { refuse = done; });
      await page.route('**/api/v1/notifications/1/read', async (route) => {
        await held;
        await route.fulfill(refused(404, 'NOT_FOUND', 'That notification is gone.'));
      });
      await page.goto('/notifications');
      const mark = page.getByRole('button', { name: /^Mark as read: Your turn at the clinic 1/ });
      await mark.click({ timeout: 45_000 });
      await expect(page.getByText('New', { exact: true })).toHaveCount(0);
      await expect(page.getByText('1 unread')).toHaveCount(0);
      await expect(mark).toBeDisabled();
      refuse();
      await expect(page.getByText('Not marked as read. That notification is gone.')).toBeVisible();
      await expect(page.getByText('New', { exact: true })).toHaveCount(1);
      await expect(page.getByText('1 unread')).toBeVisible();
      await expect(mark).toBeEnabled();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('empty, error with retry, and offline states', async ({ page, context }) => {
      await mockInbox(page, []);
      let broken = true;
      await page.route(/\/api\/v1\/notifications(\?.*)?$/, (route) => (broken ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'SERVER_ERROR', message: 'x', errors: {} }) }) : route.fallback()));
      await page.goto('/notifications');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 });
      expect(await axeViolations(page)).toEqual([]);
      broken = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('You have no notifications.')).toBeVisible();
      await expectNoHorizontalScroll(page);
      expect(await axeViolations(page)).toEqual([]);
      await context.setOffline(true);
      await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('nothing is kept for the next person on this browser', async ({ page }) => {
      const inbox = await mockInbox(page);
      let ended = false;
      await page.route('**/api/v1/auth/me', (route) => (ended ? route.fulfill({ status: 401, contentType: 'application/json', body: '{"success":false,"code":"UNAUTHENTICATED","message":"x","errors":{}}' }) : route.fallback()));
      await page.goto('/notifications');
      await expect(page.getByText('Your turn at the clinic 1')).toBeVisible({ timeout: 45_000 });
      ended = true;
      inbox.items = [];
      await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
      await expect(page.getByText('Your session ended. Please sign in again.')).toBeVisible();
      await expect(page.getByText('Your turn at the clinic 1')).toHaveCount(0);
      const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      expect(stored).not.toContain('Your turn');
    });
  });
}
