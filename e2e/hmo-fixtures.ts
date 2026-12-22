/** Synthetic HMO card fixtures; layered on mockApi. */
import type { Page } from '@playwright/test';

export const HMO = '01a1ec01-0000-7000-8000-0000000000b1';
export const CARD = '01a1ec01-0000-7000-8000-0000000000c9';

const reply = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data, meta: {}, message: null }) });

const saved = {
  id: CARD, patient_profile_id: '01a1ec01-0000-7000-8000-0000000000p1', hmo: { id: HMO, name: 'Sample Health HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null,
  membership_number_masked: '••••4321', member_name: 'Ana Reyes', relationship_to_principal: null, principal_member_id: null, valid_from: null, valid_until: '2027-12-31', expired: false,
  verification_status: 'UNVERIFIED', coverage_requires_manual_confirmation: true,
};

export async function mockHmo(page: Page, { empty = false }: { empty?: boolean } = {}): Promise<void> {
  await page.route(/\/api\/v1\/patients\/me\/hmo-memberships(\?.*)?$/, (route) =>
    route.fulfill(route.request().method() === 'POST' ? reply(saved, 201) : reply(empty ? [] : [saved])),
  );
  await page.route(/\/api\/v1\/patients\/me\/hmo-memberships\/[^/?]+$/, (route) => route.fulfill(reply(saved)));
  await page.route(/\/api\/v1\/search\/hmos(\?.*)?$/, (route) => route.fulfill(reply([{ id: HMO, name: 'Sample Health HMO', organization_type: 'HMO' }])));
  await page.route(/\/api\/v1\/hmos\/[^/]+\/plans$/, (route) => route.fulfill(reply([{ id: 'plan1', name: 'Sample Gold' }])));
  await page.route(/\/api\/v1\/hmos\/match$/, (route) => route.fulfill(reply({ normalized: { name: 'x', match_key: 'x' }, outcome: 'CANDIDATES', candidates: [{ hmo_id: HMO, name: 'Sample Health HMO' }] })));
  await page.route(/\/api\/v1\/hmos\/submissions$/, (route) => route.fulfill(reply({ outcome: 'SUBMITTED', created: true, hmo: null, submission: { id: 'sub1' }, candidates: [] }, 201)));
}

/** The doctor's own acceptance rows (7M-4): a small state machine, so a sent or ended row shows on the next read. */
export async function mockAcceptances(page: Page): Promise<{ bodies: Record<string, unknown>[] }> {
  const state = { bodies: [] as Record<string, unknown>[] };
  const row = (over: object) => ({
    id: 'ac1', doctor_id: 'doc1', doctor_name: 'Dr. Ana Reyes', clinic_name: null, location_name: null, clinic_location_id: null, consultation_type: 'ONLINE',
    hmo: { id: HMO, name: 'Sample Health HMO', regulator_not_listed: false }, plan: null, loa_required: true, effective_from: '2026-01-15', effective_until: null,
    expired: false, verification_status: 'VERIFIED', review_note: null, ...over,
  });
  let rows = [row({}), row({ id: 'ac2', effective_from: '2026-02-01', verification_status: 'REJECTED', review_note: 'The agreement could not be checked.' })];
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos\/records$/, (route) => route.fulfill(reply(rows)));
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos$/, (route) => {
    const body = route.request().postDataJSON() as { effective_from: string };
    state.bodies.push(body);
    const created = row({ id: 'ac3', effective_from: body.effective_from, verification_status: 'SELF_REPORTED', loa_required: null });
    rows = [...rows, created];
    return route.fulfill(reply(created, 201));
  });
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos\/ac\d$/, (route) => {
    const id = route.request().url().split('/').pop();
    rows = rows.map((r) => (r.id === id ? { ...r, verification_status: 'EXPIRED' } : r));
    return route.fulfill(reply(null));
  });
  return state;
}
