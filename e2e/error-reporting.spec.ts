import { expect, test, type Page } from '@playwright/test';
import { mockApi, ok } from './helpers';

/**
 * The web build with error reporting on, against a host that does not exist: the request is caught here and never leaves
 * the browser. Skipped by default. Start the web server with EXPO_PUBLIC_SENTRY_DSN=https://public@sentry.invalid/1
 * (and `--clear`), then run with SENTRY_E2E=1.
 */
const MARK = 'ZZTYPED';

test.skip(!process.env.SENTRY_E2E, 'needs a web server built with a DSN (see above)');

async function breakThings(page: Page): Promise<void> {
  await page.goto(`/family/${MARK}?q=${MARK}`);
  await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 45_000 });
  await page.evaluate((mark) => {
    console.log(`console ${mark}`);
    document.body.click();
    setTimeout(() => {
      throw new TypeError(`uncaught ${mark}`);
    }, 0);
    void Promise.reject(new Error(`rejected ${mark}`));
    void Promise.reject({ patient: mark });
  }, MARK);
}

test('sends scrubbed error events only', async ({ page }) => {
  const bodies: string[] = [];
  await mockApi(page, { signedIn: true });
  await page.route('**/*sentry.invalid/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await breakThings(page);
  await expect.poll(() => bodies.length).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(2000);
  const all = bodies.join('\n');
  console.log(all);
  for (const secret of [MARK, 'patient@example.test', 'Reyes', 'localhost', 'Mozilla']) expect(all).not.toContain(secret);
  for (const body of bodies) expect(JSON.parse(body.split('\n')[1]).type).toBe('event');
});

test('carries on when the host is blocked', async ({ page }) => {
  let attempts = 0;
  await mockApi(page, { signedIn: true });
  await page.route('**/*sentry.invalid/**', (route) => {
    attempts += 1;
    return route.abort();
  });
  await breakThings(page);
  await expect.poll(() => attempts).toBeGreaterThan(0);
  await page.goto('/devices');
  await expect(page.getByRole('heading', { name: 'Signed-in devices', exact: true })).toBeVisible();
});

test('a screen that breaks is reported with where it broke in the app’s own script', async ({ page }) => {
  const bodies: string[] = [];
  await mockApi(page, { signedIn: true });
  // Deliberately not a device list: it is what breaks the screen.
  // Deliberately not a device list: it is what breaks the screen.
  await page.route('**/api/v1/auth/devices', (route) => route.fulfill(ok<object>({ length: 1 })));
  await page.route('**/*sentry.invalid/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await page.goto('/devices');
  await expect(page.getByRole('heading', { name: 'Something went wrong', exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  const all = bodies.join('\n');
  expect(all).not.toContain('is not a function');
  expect(all).not.toContain('localhost');
  const [value] = JSON.parse(bodies[0].split('\n')[2]).exception.values;
  expect(value.type).toBe('TypeError');
  expect(value.stacktrace.frames.length).toBeGreaterThan(0);
  for (const frame of value.stacktrace.frames) expect(frame.filename).toMatch(/^app:\/\/\/[\w.-]+$/);
  console.log(JSON.stringify(value.stacktrace.frames.slice(-3)));
});
