import { expect, test, type Page } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll } from './helpers';
import { CARD, mockHmo } from './hmo-fixtures';
import {
  count, DOCTOR_PAGE, entryHint, entryState, failNext, fakeReverb, JOIN_PAGE, mockPatientWalkIn, openPreview, SELF_PROFILE_ID,
  type PatientFixture,
} from './patient-walkin-fixtures';

/*
 * Increment 5.10: the patient's walk-in join and live position, against mocked API fixtures (synthetic data only).
 * The realtime tests need a Reverb app key at bundle time: see the note above `realtime` below.
 */

const JOIN_BUTTON = { name: 'Join walk-in queue: Consultation', exact: true } as const;

async function openJoin(page: Page) {
  await page.goto(JOIN_PAGE);
  await expect(page.getByRole('button', { name: 'Join queue', exact: true })).toBeVisible({ timeout: 45_000 });
}

async function openEntry(page: Page, id = 'en1') {
  await page.goto(`/walkin/${id}`);
  await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toBeVisible({ timeout: 45_000 });
}

const both = ['light', 'dark'] as const;

async function clean(page: Page) {
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
}

test.describe('doctor profile entry', () => {
  test('shows "Join walk-in queue" only when the server says the app may register', async ({ page }) => {
    await mockPatientWalkIn(page);
    await page.goto(DOCTOR_PAGE);
    await expect(page.getByRole('button', JOIN_BUTTON)).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);
  });

  test('is hidden when registration is not possible (queue paused, not allowed, or no walk-in queue)', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { preview: openPreview({ state: 'PAUSED', state_reason_code: 'paused', accepts_remote_registration: false, remote_refusal_reason_code: 'paused' }) });
    await page.goto(DOCTOR_PAGE);
    await expect(page.getByRole('heading', { name: 'Dr. Ana Reyes', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => count(fx, 'GET /walk-ins/join-preview')).toBeGreaterThan(0);
    await expect(page.getByRole('button', JOIN_BUTTON)).toHaveCount(0);

    fx.failAlways['GET /walk-ins/join-preview'] = { status: 422, code: 'VALIDATION_FAILED' };
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dr. Ana Reyes', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', JOIN_BUTTON)).toHaveCount(0);
  });

  test('asks no join preview for an appointment-only service', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await page.route(/\/api\/v1\/doctors\/[^/]+\/services$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, meta: {}, message: null, data: [
      { id: 'ps1', name: 'Consultation', consultation_type: 'IN_PERSON', clinic_location_id: 'loc1', location_name: 'Makati branch', clinic_service_id: null, is_follow_up: false, duration_minutes: 20, buffer_minutes: 5, fee: { amount: 65000, currency: 'PHP', formatted: '₱650.00' }, is_hmo_eligible: false, status: 'ACTIVE', accepts_walk_ins: false, effective_from: '2026-11-19T02:00:00Z', effective_until: null },
    ] }) }));
    await page.goto(DOCTOR_PAGE);
    await expect(page.getByRole('button', { name: 'Book a visit' })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Consultation · 20 min')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', JOIN_BUTTON)).toHaveCount(0);
    expect(count(fx, 'GET /walk-ins/join-preview')).toBe(0);
    await clean(page);
  });

  test('opens the join screen', async ({ page }) => {
    await mockPatientWalkIn(page);
    await page.goto(DOCTOR_PAGE);
    await page.getByRole('button', JOIN_BUTTON).click();
    await expect(page.getByRole('button', { name: 'Join queue', exact: true })).toBeVisible({ timeout: 45_000 });
  });
});

test.describe('join screen', () => {
  for (const scheme of both) {
    test(`the form: who, payment at the clinic, a labelled estimate, no axe violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await mockPatientWalkIn(page);
      await openJoin(page);
      await expect(page.getByText('Listed fee: ₱650.00.')).toBeVisible();
      await expect(page.getByText(/Paid at the clinic. Nothing is charged in the app/)).toBeVisible();
      await expect(page.getByText('About 10 to 30 min')).toBeVisible();
      await expect(page.getByText('This is an estimate, not a guarantee.')).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Me (Ana Reyes)', exact: true })).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Lia Reyes', exact: true })).toBeVisible();
      await clean(page);
    });
  }

  test('touch targets are at least 48 points', async ({ page }) => {
    await mockPatientWalkIn(page);
    await openJoin(page);
    for (const target of [page.getByRole('button', { name: 'Join queue', exact: true }), page.getByRole('radio', { name: 'I have an HMO', exact: true }), page.getByRole('radio', { name: 'Me (Ana Reyes)', exact: true })]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
    }
  });

  test('joining yourself with self-pay opens your place, with one key and the patient profile', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await openJoin(page);
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Queue number A-07')).toBeVisible();
    expect(fx.bodies['POST /walk-ins']?.[0]).toEqual({ doctor_service_id: 'ps1', patient_profile_id: SELF_PROFILE_ID, payer_type: 'SELF_PAY' });
    expect(fx.keys['POST /walk-ins']?.[0]).toMatch(/^[0-9a-f-]{26,36}$/i);
  });

  test('a dependant can join', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await openJoin(page);
    await page.getByRole('radio', { name: 'Lia Reyes', exact: true }).click();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    expect(fx.bodies['POST /walk-ins']?.[0]).toMatchObject({ patient_profile_id: '01a1ec01-0000-7000-8000-0000000000d1' });
  });

  test('HMO: says the clinic confirms coverage, takes a free-text card name only, and sends no membership', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await openJoin(page);
    await page.getByRole('radio', { name: 'I have an HMO', exact: true }).click();
    await expect(page.getByText('Only the clinic can confirm HMO coverage. The name you type is not checked by MediConnect.')).toBeVisible();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText(/Enter the HMO name as printed on your card/)).toBeVisible();
    expect(count(fx, 'POST /walk-ins')).toBe(0);
    await expect(page.getByLabel('HMO name on your card')).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.getByLabel('HMO name on your card').fill('Acme Health');
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    expect(fx.bodies['POST /walk-ins']?.[0]).toEqual({ doctor_service_id: 'ps1', patient_profile_id: SELF_PROFILE_ID, payer_type: 'HMO', hmo_card_name_text: 'Acme Health' });
    await expect(page.getByText('HMO (as you told us, not confirmed)')).toBeVisible();
  });

  test('the late-risk box appears when the preview asks and blocks joining until ticked', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { preview: openPreview({ requires_late_risk_acknowledgement: true, estimate: { min_minutes: 90, max_minutes: 150, is_estimate: true, may_not_be_served_today: true, wait_status: 'ESTIMATED' } }) });
    await openJoin(page);
    await expect(page.getByText('You may not be served today.')).toBeVisible();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Tick this box to join.')).toBeVisible();
    expect(count(fx, 'POST /walk-ins')).toBe(0);
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('checkbox', { name: 'I understand the clinic may not be able to see me today.' }).click();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    expect(fx.bodies['POST /walk-ins']?.[0]).toMatchObject({ acknowledge_late_risk: true });
  });

  test('a server late-risk demand shows the box, and the second try uses a new key', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    failNext(fx, 'POST /walk-ins', { status: 409, code: 'LATE_RISK_ACK_REQUIRED' });
    await openJoin(page);
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await page.getByRole('checkbox', { name: 'I understand the clinic may not be able to see me today.' }).click();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    const [first, second] = fx.keys['POST /walk-ins'];
    expect(second).not.toBe(first);
  });

  test('a dropped request is retried with the same key', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await openJoin(page);
    let dropped: string | undefined;
    await page.route('**/api/v1/walk-ins', (route) => {
      if (route.request().method() === 'POST' && dropped === undefined) {
        dropped = route.request().headers()['idempotency-key'] ?? '';
        void route.abort('connectionfailed');
        return;
      }
      return route.fallback();
    });
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText(/could not reach MediConnect/)).toBeVisible();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    expect(dropped).toBeTruthy();
    expect(fx.keys['POST /walk-ins']).toEqual([dropped]);
  });

  test('loading, then an error with Try again when the preview cannot be read', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    fx.hold['GET /walk-ins/join-preview'] = true;
    await page.goto(JOIN_PAGE);
    await expect(page.getByText('Checking the queue')).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);
    fx.hold['GET /walk-ins/join-preview'] = false;
    await expect(page.getByRole('button', { name: 'Join queue', exact: true })).toBeVisible();

    fx.failAlways['GET /walk-ins/join-preview'] = { status: 500, code: 'SERVER_ERROR' };
    await page.reload();
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);
  });

  test('offline: joining is disabled and says so', async ({ page, context }) => {
    await mockPatientWalkIn(page);
    await openJoin(page);
    await context.setOffline(true);
    await expect(page.getByText('You are offline. Connect to join the queue.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join queue', exact: true })).toBeDisabled();
    await context.setOffline(false);
  });
});

test.describe('answers that are screens, not errors', () => {
  const cases = [
    { code: 'QUEUE_CLOSED', reason: 'closed', title: 'The queue is closed', text: 'The queue is closed for today.' },
    { code: 'QUEUE_FULL', reason: undefined, title: 'The queue is full', text: /reached its limit for today/ },
    { code: 'QUEUE_NOT_STARTED', reason: undefined, title: 'The queue has not started', text: /has not checked in yet/ },
    { code: 'REGISTRATION_NOT_ALLOWED', reason: 'mobile_not_verified', title: 'You cannot join from the app', text: /Verify your mobile number/ },
    { code: 'DAILY_LIMIT_REACHED', reason: 'patients_per_account_per_day', title: 'Daily limit reached', text: /try again tomorrow/ },
  ] as const;
  for (const c of cases) {
    for (const scheme of both) {
      test(`${c.code} is a screen with a way back (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        const fx = await mockPatientWalkIn(page);
        failNext(fx, 'POST /walk-ins', { status: 409, code: c.code, reason_code: c.reason });
        await openJoin(page);
        await page.getByRole('button', { name: 'Join queue', exact: true }).click();
        await expect(page.getByRole('heading', { name: c.title, exact: true })).toBeVisible({ timeout: 45_000 });
        await expect(page.getByText(c.text)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Join queue', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Back to doctor', exact: true })).toBeVisible();
        await clean(page);
      });
    }
  }

  test('ENTRY_ALREADY_LIVE opens the place the patient already has', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState({ id: 'en9', label: 'A-03' })] });
    failNext(fx, 'POST /walk-ins', { status: 409, code: 'ENTRY_ALREADY_LIVE', errors: { entry_id: ['en9'] } });
    await openJoin(page);
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'You are already in this queue', exact: true })).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('button', { name: 'View your place', exact: true }).click();
    await expect(page.getByText('Queue number A-03')).toBeVisible({ timeout: 45_000 });
  });

  test('a preview that refuses registration is a screen from the start', async ({ page }) => {
    await mockPatientWalkIn(page, { preview: openPreview({ state: 'CLOSED', state_reason_code: 'cutoff_passed', accepts_remote_registration: false, remote_refusal_reason_code: 'cutoff_passed', estimate: null }) });
    await page.goto(JOIN_PAGE);
    await expect(page.getByRole('heading', { name: 'You cannot join right now', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('The cutoff time for joining today has passed.')).toBeVisible();
    await clean(page);
  });
});

test.describe('entry screen', () => {
  const states = [
    { status: 'WAITING', headline: 'You are in line' },
    { status: 'REGISTERED', headline: 'You joined the queue' },
    { status: 'CALLED', headline: "It's your turn" },
    { status: 'IN_CONSULTATION', headline: 'Your consultation is in progress' },
    { status: 'COMPLETED', headline: 'Your visit is complete' },
    { status: 'SKIPPED', headline: 'Your number was skipped' },
    { status: 'NO_SHOW', headline: 'You were marked as not present' },
    { status: 'CANCELLED', headline: 'This place was cancelled' },
  ] as const;
  for (const s of states) {
    for (const scheme of both) {
      test(`${s.status} reads in plain words (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await mockPatientWalkIn(page, { entries: [entryState({ status: s.status })] });
        await openEntry(page);
        await expect(page.getByText(s.headline).first()).toBeVisible();
        await expect(page.getByText('Queue number A-07')).toBeVisible();
        await clean(page);
      });
    }
  }

  test('a waiting entry shows its place, a range labelled as an estimate, and that alerts may not arrive', async ({ page }) => {
    await mockPatientWalkIn(page, { entries: [entryState()] });
    await openEntry(page);
    await expect(page.getByText('Place in line: 3')).toBeVisible();
    await expect(page.getByText('About 10 to 30 min')).toBeVisible();
    await expect(page.getByText('This is an estimate, not a guarantee.')).toBeVisible();
    await expect(page.getByText(/Alerts may not arrive while the app is closed/)).toBeVisible();
    await expect(page.getByText(/Listed fee: ₱650.00/)).toBeVisible();
  });

  test('"You may not be served today" appears only when the server says so; withheld minutes show no number', async ({ page }) => {
    await mockPatientWalkIn(page, { entries: [entryState({ estimate: { position: 9, min_minutes: null, max_minutes: null, is_estimate: true, may_not_be_served_today: true, wait_status: 'NOT_AVAILABLE_YET' } })] });
    await openEntry(page);
    await expect(page.getByText('You may not be served today.')).toBeVisible();
    await expect(page.getByText('No estimate yet.')).toBeVisible();
    await expect(page.getByText(/About \d+ to \d+ min/)).toHaveCount(0);
  });

  test('CALLED shows the "It\'s your turn" banner and no cancel', async ({ page }) => {
    await mockPatientWalkIn(page, { entries: [entryState({ status: 'CALLED' })] });
    await openEntry(page);
    await expect(page.getByRole('alert').filter({ hasText: "It's your turn" })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Leave the queue', exact: true })).toHaveCount(0);
  });

  test('cancel has a confirm step; keeping the place sends nothing', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState()] });
    await openEntry(page);
    await page.getByRole('button', { name: 'Leave the queue', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Leave the queue?', exact: true })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Keep my place', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Leave the queue?', exact: true })).toHaveCount(0);
    expect(count(fx, 'POST /walk-ins/:id/cancel')).toBe(0);
  });

  test('confirming cancel sends the reason code and shows the cancelled state', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState()] });
    await openEntry(page);
    await page.getByRole('button', { name: 'Leave the queue', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, leave the queue', exact: true }).click();
    await expect(page.getByText('This place was cancelled')).toBeVisible();
    expect(fx.bodies['POST /walk-ins/:id/cancel']?.[0]).toEqual({ reason_code: 'PATIENT_REQUEST' });
    expect(fx.keys['POST /walk-ins/:id/cancel']?.[0]).toBeTruthy();
    await expect(page.getByRole('button', { name: 'Leave the queue', exact: true })).toHaveCount(0);
  });

  test('a refused cancel shows a plain message', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState()] });
    failNext(fx, 'POST /walk-ins/:id/cancel', { status: 409, code: 'INVALID_STATE_TRANSITION', errors: { status: ['CALLED'] } });
    await openEntry(page);
    await page.getByRole('button', { name: 'Leave the queue', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, leave the queue', exact: true }).click();
    await expect(page.getByText('This place can no longer be cancelled. It has been refreshed.')).toBeVisible();
  });

  test('a missing entry is an empty state; a server error offers Try again; loading is announced', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await page.goto('/walkin/nope');
    await expect(page.getByText('We cannot find this place in a queue. It may have ended.')).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);

    fx.entries.push(entryState());
    fx.failAlways['GET /walk-ins/:id'] = { status: 500, code: 'SERVER_ERROR' };
    await page.goto('/walkin/en1');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);

    delete fx.failAlways['GET /walk-ins/:id'];
    fx.hold['GET /walk-ins/:id'] = true;
    await page.goto('/walkin/en1');
    await expect(page.getByText('Loading your place')).toBeVisible({ timeout: 45_000 });
    expect(await axeViolations(page)).toEqual([]);
    fx.hold['GET /walk-ins/:id'] = false;
    await expect(page.getByText('Queue number A-07')).toBeVisible();
  });

  test('offline: says so and disables leaving the queue', async ({ page, context }) => {
    await mockPatientWalkIn(page, { entries: [entryState()] });
    await openEntry(page);
    await context.setOffline(true);
    await expect(page.getByText('You are offline. This may be out of date.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Leave the queue', exact: true })).toBeDisabled();
    await context.setOffline(false);
  });
});

test.describe('home tab', () => {
  test('shows no walk-in card when the patient has no live place', async ({ page }) => {
    await mockPatientWalkIn(page, { entries: [entryState({ status: 'COMPLETED' })] });
    await page.goto('/');
    await expect(page.getByText('Find a doctor').first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toHaveCount(0);
  });

  for (const scheme of both) {
    test(`shows a card that finds the live place again (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await mockPatientWalkIn(page, { entries: [entryState()] });
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('A-07 · In line')).toBeVisible();
      await clean(page);
      await page.getByRole('button', { name: 'View place A-07', exact: true }).click();
      await expect(page.getByText('Queue number A-07')).toBeVisible({ timeout: 45_000 });
    });
  }

  test('says "It\'s your turn" on the card when called', async ({ page }) => {
    await mockPatientWalkIn(page, { entries: [entryState({ status: 'CALLED' })] });
    await page.goto('/');
    await expect(page.getByText("It's your turn")).toBeVisible({ timeout: 45_000 });
  });
});

/*
 * Realtime, via page.routeWebSocket (the Pusher protocol, faked). The Expo web bundle reads the Reverb key when the dev
 * server starts, so these run only when the server is started with all four variables, for example:
 *   EXPO_PUBLIC_REVERB_APP_KEY=mediconnect-e2e-key EXPO_PUBLIC_REVERB_HOST=reverb.example.test EXPO_PUBLIC_REVERB_PORT=8080 \
 *   EXPO_PUBLIC_REVERB_SCHEME=http pnpm e2e -- e2e/patient-walkin.spec.ts
 * Without the key the app runs with no live updates (the app only polls) and these tests are skipped.
 */
const REALTIME_KEY = process.env.EXPO_PUBLIC_REVERB_APP_KEY ?? '';

test.describe('realtime entry hints', () => {
  test.skip(!REALTIME_KEY, 'set EXPO_PUBLIC_REVERB_APP_KEY when starting the dev server (see the note above)');

  test('a patient is live on the user channel alone: no late-updates notice, and a status hint shows "It\'s your turn"', async ({ page }) => {
    const fx: PatientFixture = await mockPatientWalkIn(page, { entries: [entryState()] });
    const { sockets } = await fakeReverb(page, REALTIME_KEY);
    await openEntry(page);
    await expect(page.getByText(/Updates may be up to 30 seconds late/)).toHaveCount(0, { timeout: 45_000 });
    expect(sockets.length).toBeGreaterThan(0);
    await expect(page.getByText('You are in line')).toBeVisible();

    fx.entries[0].status = 'CALLED';
    const before = count(fx, 'GET /walk-ins/:id');
    sockets[0].send(entryHint('en1', 'CALLED', 5));
    await expect(page.getByRole('alert').filter({ hasText: "It's your turn" })).toBeVisible({ timeout: 15_000 });
    expect(count(fx, 'GET /walk-ins/:id')).toBeGreaterThan(before);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('after a queue transfer, a hint with a lower version still refetches and shows the new status', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState()] });
    const { sockets } = await fakeReverb(page, REALTIME_KEY);
    await openEntry(page);
    await expect(page.getByText(/Updates may be up to 30 seconds late/)).toHaveCount(0, { timeout: 45_000 });

    sockets[0].send(entryHint('en1', 'WAITING', 40));
    await expect.poll(() => count(fx, 'GET /walk-ins/:id')).toBeGreaterThan(1);
    fx.entries[0].status = 'CALLED';
    sockets[0].send(entryHint('en1', 'CALLED', 7));
    await expect(page.getByRole('alert').filter({ hasText: "It's your turn" })).toBeVisible({ timeout: 15_000 });
  });

  test('a dropped socket shows the late-updates notice and refetches when it reconnects', async ({ page }) => {
    const fx = await mockPatientWalkIn(page, { entries: [entryState()] });
    const { sockets, setRefuse } = await fakeReverb(page, REALTIME_KEY);
    await openEntry(page);
    await expect(page.getByText(/Updates may be up to 30 seconds late/)).toHaveCount(0, { timeout: 45_000 });

    setRefuse(true);
    sockets[0].close({ code: 1006, reason: 'test drop' });
    await expect(page.getByText(/Updates may be up to 30 seconds late/)).toBeVisible({ timeout: 15_000 });
    const before = count(fx, 'GET /walk-ins/:id');
    setRefuse(false);
    await expect.poll(() => sockets.length, { timeout: 45_000 }).toBeGreaterThan(1);
    await expect(page.getByText(/Updates may be up to 30 seconds late/)).toHaveCount(0, { timeout: 45_000 });
    await expect.poll(() => count(fx, 'GET /walk-ins/:id')).toBeGreaterThan(before);
  });
});

test.describe('a saved HMO card', () => {
  for (const scheme of both) {
    test(`is sent instead of a typed name, and coverage reads as not confirmed (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const fx = await mockPatientWalkIn(page);
      await mockHmo(page);
      await openJoin(page);
      await page.getByRole('radio', { name: 'I have an HMO', exact: true }).click();
      await page.getByRole('radio', { name: /^Sample Health HMO/ }).click();
      await expect(page.getByLabel('HMO name on your card')).toHaveCount(0);
      await clean(page);
      await page.getByRole('button', { name: 'Join queue', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toBeVisible({ timeout: 45_000 });
      expect(fx.bodies['POST /walk-ins']).toEqual([{ doctor_service_id: 'ps1', patient_profile_id: SELF_PROFILE_ID, payer_type: 'HMO', hmo_membership_id: CARD }]);
      await expect(page.getByText(/HMO coverage: not confirmed yet/)).toBeVisible();
      await clean(page);
    });
  }

  test('a refused card leaves the other ways to join', async ({ page }) => {
    const fx = await mockPatientWalkIn(page);
    await mockHmo(page);
    failNext(fx, 'POST /walk-ins', { status: 422, code: 'VALIDATION_FAILED', errors: { hmo_membership_id: ['This doctor is not confirmed to accept this HMO here on that date.'] } });
    await openJoin(page);
    await page.getByRole('radio', { name: 'I have an HMO', exact: true }).click();
    await page.getByRole('radio', { name: /^Sample Health HMO/ }).click();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByText(/not confirmed to accept this HMO here on that date. You are not in the queue yet/)).toBeVisible();
    await clean(page);
    await page.getByRole('radio', { name: 'I will pay myself' }).click();
    await page.getByRole('button', { name: 'Join queue', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your walk-in place', exact: true })).toBeVisible({ timeout: 45_000 });
  });
});
