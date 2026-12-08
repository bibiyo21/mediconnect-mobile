import { expect, test, type Page } from '@playwright/test';
import { DOCTOR_PAGE, entryState, failNext, JOIN_PAGE, mockPatientWalkIn, openPreview, type ApiFailure, type PatientFixture } from './patient-walkin-fixtures';

/**
 * WIP screenshots of the patient's walk-in join and live position (increment 5.10), in the running Expo web app with
 * SYNTHETIC fixtures only (made-up names such as "Ana Reyes", example.test addresses, made-up ids).
 * Run from mobile/: WIP_SHOTS=1 pnpm exec playwright test wip-shots-patient-walkin --project=desktop --project=mobile
 * Output: ../docs/wip-screenshots/phase-5/patient-walkin/ (relative to mobile/, the Playwright working directory).
 */
const OUT_DIR = '../docs/wip-screenshots/phase-5/patient-walkin';

interface Shot {
  name: string;
  path: string;
  heading: string | { role: 'button'; name: string };
  fixture?: Partial<PatientFixture>;
  /** A refusal queued for the join, followed by a tap on Join queue. */
  join?: ApiFailure;
  before?: (page: Page) => Promise<void>;
}

const late = openPreview({ requires_late_risk_acknowledgement: true, estimate: { min_minutes: 90, max_minutes: 150, is_estimate: true, may_not_be_served_today: true, wait_status: 'ESTIMATED' } });

const shots: Shot[] = [
  { name: 'doctor-profile-join', path: DOCTOR_PAGE, heading: { role: 'button', name: 'Join walk-in queue: Consultation' } },
  { name: 'join-form', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' } },
  { name: 'join-hmo', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, before: async (p) => { await p.getByRole('radio', { name: 'I have an HMO', exact: true }).click(); await p.getByLabel('HMO name on your card').fill('Acme Health'); } },
  { name: 'join-late-risk', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, fixture: { preview: late } },
  { name: 'join-queue-closed', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, join: { status: 409, code: 'QUEUE_CLOSED', reason_code: 'cutoff_passed' } },
  { name: 'join-queue-full', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, join: { status: 409, code: 'QUEUE_FULL' } },
  { name: 'join-not-allowed', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, join: { status: 409, code: 'REGISTRATION_NOT_ALLOWED', reason_code: 'remote_registration_off' } },
  { name: 'join-already-live', path: JOIN_PAGE, heading: { role: 'button', name: 'Join queue' }, fixture: { entries: [entryState({ id: 'en9', label: 'A-03' })] }, join: { status: 409, code: 'ENTRY_ALREADY_LIVE', errors: { entry_id: ['en9'] } } },
  { name: 'entry-waiting', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState()] } },
  { name: 'entry-no-estimate', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState({ estimate: { position: 9, min_minutes: null, max_minutes: null, is_estimate: true, may_not_be_served_today: true, wait_status: 'NOT_AVAILABLE_YET' } })] } },
  { name: 'entry-called', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState({ status: 'CALLED' })] } },
  { name: 'entry-skipped', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState({ status: 'SKIPPED' })] } },
  { name: 'entry-completed', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState({ status: 'COMPLETED' })] } },
  { name: 'entry-cancel-confirm', path: '/walkin/en1', heading: 'Your walk-in place', fixture: { entries: [entryState()] }, before: async (p) => { await p.getByRole('button', { name: 'Leave the queue', exact: true }).click(); } },
  { name: 'entry-not-found', path: '/walkin/nope', heading: 'Your walk-in place' },
  { name: 'home-card', path: '/', heading: 'Your walk-in place', fixture: { entries: [entryState()] } },
];

/** fullPage does not capture RN Web content (the screen scrolls inside a ScrollView): grow the viewport to the content. */
async function growViewportToContent(page: Page) {
  for (let i = 0; i < 4; i++) {
    const overflow = await page.evaluate(() => {
      let worst = 0;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
        const overflowY = getComputedStyle(el).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) worst = Math.max(worst, el.scrollHeight - el.clientHeight);
      }
      return worst;
    });
    if (overflow <= 1) return;
    const vp = page.viewportSize();
    if (!vp) return;
    await page.setViewportSize({ width: vp.width, height: vp.height + Math.ceil(overflow) });
    await page.waitForTimeout(150);
  }
}

for (const s of shots) {
  for (const theme of ['light', 'dark'] as const) {
    test(`wip shot: patient-walkin/${s.name}-${theme}`, async ({ page }, info) => {
      test.skip(!process.env.WIP_SHOTS, 'set WIP_SHOTS=1 to capture');
      test.skip(info.project.name === 'tablet', 'desktop + mobile only');
      const fx = await mockPatientWalkIn(page, s.fixture ?? {});
      if (s.join) failNext(fx, 'POST /walk-ins', s.join);
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(s.path);
      const ready = typeof s.heading === 'string' ? page.getByRole('heading', { name: s.heading, exact: true }) : page.getByRole(s.heading.role, { name: s.heading.name, exact: true });
      await expect(ready.first()).toBeVisible({ timeout: 45_000 });
      if (s.name === 'entry-not-found') await expect(page.getByText(/We cannot find this place/)).toBeVisible();
      if (s.before) await s.before(page);
      if (s.join) {
        await page.getByRole('button', { name: 'Join queue', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Back to doctor', exact: true })).toBeVisible();
      }
      await growViewportToContent(page);
      await page.screenshot({ path: `${OUT_DIR}/${s.name}-${theme}-${info.project.name}.png` });
    });
  }
}
