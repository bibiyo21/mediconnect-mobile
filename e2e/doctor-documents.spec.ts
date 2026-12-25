import { expect, test, type Page, type Route } from '@playwright/test';
import { axeViolations, expectNoHorizontalScroll, mockApi, ok as answer, bare } from './helpers';
import type { Data, Schema } from '../testing/contract';

/* The doctor's licence documents and submit for review. API mocked; every file and name is synthetic. */

// Node's Buffer, which Playwright's file chooser takes; the project carries no Node types.
declare const Buffer: { from(text: string): never; alloc(size: number): never };
const SHOTS = process.env.DOCS_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
};

const ok = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);
const refused = (status: number, code: string, errors: Record<string, string[]> = {}) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Refused.', errors, code }) });

const doc = (id: string, extra: Partial<Schema<'CredentialResource'>> = {}): Schema<'CredentialResource'> => ({
  id, credential_type: 'PRC_ID', original_filename: `${id}.pdf`, mime_type: 'application/pdf', size_bytes: 8, scan_status: 'CLEAN', status: 'SUBMITTED',
  review_note: null, expires_on: null, downloadable: true, uploaded_at: '2026-12-20T02:00:00Z', ...extra,
});
type Doc = Schema<'CredentialResource'>;

const profile = (status: Data<'/doctors/me'>['onboarding_status']): Data<'/doctors/me'> => ({
  id: 'doc1', display_name: 'Dr. Test Reyes', professional_title: 'MD', biography: null, prc_license_number_masked: '•••567', license_verification_status: 'NOT_VERIFIED',
  onboarding_status: status, licence_locked: false, medical_school: null, years_experience: null, gender: null, languages: ['en'], specialties: [], specialty_review_pending: false,
  education: [], experience: [], profile_completeness: 35,
  verification_history: status === 'REJECTED' ? [{ from_status: 'UNDER_REVIEW', to_status: 'REJECTED', reason: 'The PRC ID photo is unreadable.', occurred_at: '2026-12-19T01:00:00Z' }] : [],
});

interface Server {
  status: Data<'/doctors/me'>['onboarding_status'];
  docs: Doc[];
  posts: string[];
  submits: number;
  /** What the next upload does: answer, lose the answer after saving, or refuse. */
  upload: 'ok' | 'lost' | Parameters<Route['fulfill']>[0];
  submit: 'ok' | Parameters<Route['fulfill']>[0];
}

async function open(page: Page, init: Partial<Server> = {}, path = '/doctor/documents') {
  const server: Server = { status: 'REGISTERED', docs: [], posts: [], submits: 0, upload: 'ok', submit: 'ok', ...init };
  await mockApi(page, { signedIn: true, doctor: 'REGISTERED' });
  await page.route('**/api/v1/doctors/me', (route) => route.fulfill(ok<Data<'/doctors/me'>>(profile(server.status))));
  await page.route('**/api/v1/doctors/me/credentials', (route) => {
    if (route.request().method() === 'GET') return route.fulfill(ok<Data<'/doctors/me/credentials'>>(server.docs));
    server.posts.push(route.request().postData() ?? '');
    const added = doc(`new${server.posts.length}`, { original_filename: 'prc-id.pdf', scan_status: 'PENDING_SCAN', downloadable: false });
    if (server.upload === 'ok') {
      server.docs = [...server.docs, added];
      return route.fulfill(ok<Data<'/doctors/me/credentials', 'post'>>(added, 201));
    }
    if (server.upload === 'lost') {
      server.docs = [...server.docs, added];
      return route.abort();
    }
    return route.fulfill(server.upload);
  });
  await page.route(/\/api\/v1\/doctors\/me\/credentials\/[^/]+$/, (route) => {
    const id = route.request().url().split('/').pop();
    server.docs = server.docs.filter((d) => d.id !== id);
    return route.fulfill(bare(200));
  });
  await page.route(/\/api\/v1\/doctors\/me\/credentials\/[^/]+\/download-url$/, (route) => route.fulfill(ok<Data<'/doctors/me/credentials/{credentialId}/download-url'>>({ url: 'https://files.example.test/signed?signature=test', expires_at: '2026-12-20T02:05:00Z' })));
  await page.context().route('https://files.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'synthetic' }));
  await page.route('**/api/v1/doctors/me/submit-for-review', (route) => {
    server.submits += 1;
    if (server.submit !== 'ok') return route.fulfill(server.submit);
    server.status = 'DOCUMENTS_SUBMITTED';
    return route.fulfill(ok<Data<'/doctors/me/submit-for-review', 'post'>>(profile(server.status)));
  });
  await page.goto(path);
  return server;
}

const ready = (page: Page) => expect(page.getByRole('heading', { name: 'Your documents' })).toBeVisible({ timeout: 45_000 });

async function choose(page: Page, name = 'prc-id.pdf', mimeType = 'application/pdf', buffer = Buffer.from('%PDF-1.4')) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose a file' }).click();
  await (await chooser).setFiles({ name, mimeType, buffer });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`list, form and submit: no axe violations, no sideways scroll, 48 pt targets (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, {
      status: 'REJECTED',
      docs: [
        doc('old', { status: 'REJECTED', review_note: 'The photo is blurred.', expires_on: '2025-01-31' }),
        doc('wait', { credential_type: 'DIPLOMA', scan_status: 'PENDING_SCAN', downloadable: false }),
        doc('bad', { credential_type: 'OTHER', scan_status: 'QUARANTINED', downloadable: false }),
      ],
    });
    await ready(page);
    await expect(page.getByText('Changes needed: The PRC ID photo is unreadable.')).toBeVisible();
    await expect(page.getByText('Reviewer: The photo is blurred.')).toBeVisible();
    await page.getByRole('radio', { name: 'PRC ID' }).click();
    await choose(page);
    await expect(page.getByText('Chosen: prc-id.pdf')).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
    for (const name of ['Choose a file', 'Upload document', 'Submit for review', 'Open PRC ID, old.pdf', 'Remove PRC ID, old.pdf']) {
      expect((await page.getByRole('button', { name }).boundingBox())?.height ?? 0, name).toBeGreaterThanOrEqual(48);
    }
    // The browser's own chooser offers photos: there is one button.
    await expect(page.getByRole('button', { name: 'Choose a photo' })).toHaveCount(0);
    await shot(page, `rejected-${scheme}`);
  });
}

test('from the doctor home: send the PRC ID, wait for the check, submit', async ({ page }) => {
  const server = await open(page, {}, '/doctor');
  await page.getByRole('button', { name: 'Licence documents' }).click({ timeout: 45_000 });
  await ready(page);
  await expect(page.getByText('You have not sent any document yet.')).toBeVisible();
  await shot(page, 'empty');
  await page.getByRole('radio', { name: 'PRC ID' }).click();
  await choose(page);
  await page.getByLabel('Expiry date (optional)').fill('2030-01-31');
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText('Uploaded. It is now being checked for malware.')).toBeVisible();
  await expect(page.getByText('Security check: waiting. This usually takes a few minutes.')).toBeVisible();
  await shot(page, 'waiting');
  expect(server.posts).toHaveLength(1);
  // The body is absent in some engines; when it is there it names the type, the file and the expiry.
  if (server.posts[0]) for (const part of ['name="credential_type"', 'PRC_ID', 'filename="prc-id.pdf"', 'name="expires_on"', '2030-01-31']) expect(server.posts[0]).toContain(part);
  // The scan finishes; the list notices by itself.
  server.docs = server.docs.map((d) => ({ ...d, scan_status: 'CLEAN', downloadable: true }));
  await expect(page.getByText('Security check: passed.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Sent for review. You will be notified of the result.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit for review' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await shot(page, 'submitted');
  expect(server.submits).toBe(1);
});

test('a rejected profile: remove the document, send a new one and submit again', async ({ page }) => {
  const server = await open(page, { status: 'REJECTED', docs: [doc('old', { status: 'REJECTED', review_note: 'The photo is blurred.' })] });
  await ready(page);
  await page.getByRole('button', { name: 'Remove PRC ID, old.pdf' }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(page.getByText('The document was removed.')).toBeVisible();
  await page.getByRole('radio', { name: 'PRC ID' }).click();
  await choose(page);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText('Uploaded. It is now being checked for malware.')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Sent for review. You will be notified of the result.')).toBeVisible();
  expect(server.submits).toBe(1);
});

test('refused files and refused submits say why', async ({ page }) => {
  const server = await open(page, { submit: refused(422, 'VALIDATION_FAILED', { credentials: ['Upload your PRC ID. It must finish its security check before you submit.'] }) });
  await ready(page);
  await choose(page, 'notes.docx', 'application/msword');
  await expect(page.getByText('Choose a PDF, JPEG or PNG file.')).toBeVisible();
  await choose(page, 'big.pdf', 'application/pdf', Buffer.alloc(10 * 1024 * 1024 + 1));
  await expect(page.getByText('This file is too large. The limit is 10 MB.')).toBeVisible();
  await shot(page, 'too-large');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Upload your PRC ID. It must finish its security check before you submit.')).toBeVisible();
  server.upload = refused(422, 'VALIDATION_FAILED', { file: ['Upload a PDF, JPEG or PNG file.'] });
  await page.getByRole('radio', { name: 'PRC ID' }).click();
  await choose(page);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText('Upload a PDF, JPEG or PNG file.', { exact: true })).toBeVisible();
  expect(server.posts).toHaveLength(1);
});

test('a lost answer: the list is asked again and the file is not sent twice', async ({ page }) => {
  const server = await open(page, { upload: 'lost' });
  await ready(page);
  await page.getByRole('radio', { name: 'PRC ID' }).click();
  await choose(page);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText(/We got no answer/)).toBeVisible();
  await shot(page, 'no-answer');
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText('Your earlier try arrived. The document is in the list.')).toBeVisible();
  expect(server.posts).toHaveLength(1);
});

test('a clean document opens through a fresh link', async ({ page }) => {
  await open(page, { docs: [doc('a')] });
  await ready(page);
  const popup = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Open PRC ID, a.pdf' }).click();
  await expect.poll(async () => (await popup).url()).toBe('https://files.example.test/signed?signature=test');
  // A blocked pop-up cannot be told from an opened one.
  await expect(page.getByText('If nothing opened, allow pop-ups for this site and press “Open” again.')).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`waiting for a reviewer: only what can still be done is said (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, {
      status: 'DOCUMENTS_SUBMITTED',
      docs: [
        doc('bad', { scan_status: 'QUARANTINED', downloadable: false }),
        doc('failed', { scan_status: 'SCAN_FAILED', downloadable: false }),
        ...Array.from({ length: 8 }, (_, i) => doc(`d${i}`)),
      ],
    });
    await ready(page);
    await expect(page.getByText('Send a clean copy. This entry stays until the review is finished.')).toBeVisible();
    await expect(page.getByText('You can keep up to 10 documents. You cannot add more until the review is finished.')).toBeVisible();
    await expect(page.getByText(/Remove/)).toHaveCount(0);
    await expect(page.getByText('Opens in your browser, which may save a copy on this device.')).toHaveCount(8);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, `waiting-full-${scheme}`);
  });
}

test('offline: says so and sends nothing', async ({ page }) => {
  await open(page, { docs: [doc('a')] });
  await ready(page);
  await page.context().setOffline(true);
  await expect(page.getByText('You are offline. Connect to make changes.')).toBeVisible();
  for (const name of ['Upload document', 'Submit for review', 'Choose a file']) await expect(page.getByRole('button', { name })).toBeDisabled();
  await shot(page, 'offline');
});

test('a list that does not load has a retry', async ({ page }) => {
  await mockApi(page, { signedIn: true, doctor: 'REGISTERED' });
  let fail = true;
  await page.route('**/api/v1/doctors/me/credentials', (route) => route.fulfill(fail ? refused(500, 'SERVER_ERROR') : ok<Data<'/doctors/me/credentials'>>([])));
  await page.goto('/doctor/documents');
  await expect(page.getByText('Something went wrong on our side. Please try again.')).toBeVisible({ timeout: 45_000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('You have not sent any document yet.')).toBeVisible();
});

test('after verification the list is reached from the doctor home and is read only', async ({ page }) => {
  await open(page, { status: 'VERIFIED', docs: [doc('a', { status: 'ACCEPTED' })] }, '/doctor');
  await page.getByRole('button', { name: 'Licence documents' }).click({ timeout: 45_000 });
  await ready(page);
  await expect(page.getByText('Your profile is under review or already verified, so documents cannot be changed.')).toBeVisible();
  for (const name of ['Upload document', 'Submit for review']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
});
