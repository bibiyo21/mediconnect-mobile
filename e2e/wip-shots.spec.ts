import { expect, test } from '@playwright/test';
import { mockApi } from './helpers';

/**
 * WIP screenshots of the real running Expo web app (mocked API fixtures only,
 * no production data). Run: pnpm e2e:wip   -> ../docs/wip-screenshots/
 * Desktop and mobile projects only.
 */
const PHASE = process.env.WIP_PHASE ?? 'phase-7'; // never an earlier phase: its screenshots are that phase's record

const shots = [
  { feature: 'home', name: 'home', path: '/', heading: 'Hello, Ana' },
  { feature: 'profile', name: 'profile', path: '/profile', heading: 'Your profile' },
  { feature: 'family', name: 'family-list', path: '/family', heading: 'Family members' },
  { feature: 'family', name: 'family-add', path: '/family/new', heading: 'Add a family member' },
  { feature: 'account', name: 'delete-account', path: '/delete-account', heading: 'Delete your account' },
  { feature: 'authentication', name: 'sign-in', path: '/sign-in', heading: 'Welcome back', signedIn: false },
] as const;

for (const s of shots) {
  test(`wip shot: ${s.feature}/${s.name}`, async ({ page }, info) => {
    test.skip(!process.env.WIP_SHOTS, 'set WIP_SHOTS=1 (pnpm e2e:wip) to capture');
    test.skip(info.project.name === 'tablet', 'desktop + mobile only');
    await mockApi(page, { signedIn: 'signedIn' in s ? s.signedIn : true });
    await page.goto(s.path);
    await expect(page.getByRole('heading', { name: s.heading, exact: true })).toBeVisible({ timeout: 45_000 });
    await page.screenshot({ path: `${info.config.rootDir}/../../docs/wip-screenshots/${PHASE}/${s.feature}/${s.name}-${info.project.name}.png`, fullPage: true });
  });
}
