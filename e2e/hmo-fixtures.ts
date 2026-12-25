/** Synthetic HMO card fixtures; layered on mockApi. */
import type { Page } from '@playwright/test';
import type { Card, Data, Schema } from '../testing/contract';
import { ok as answer } from './helpers';

export const HMO = '01a1ec01-0000-7000-8000-0000000000b1';
export const CARD = '01a1ec01-0000-7000-8000-0000000000c9';

const reply = <T = never,>(data: NoInfer<T>, status = 200) => answer<T>(data, status);

const saved: Card = {
  id: CARD, patient_profile_id: '01a1ec01-0000-7000-8000-0000000000p1', hmo: { id: HMO, name: 'Sample Health HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null,
  membership_number_masked: '••••4321', member_name: 'Ana Reyes', relationship_to_principal: null, principal_member_id: null, valid_from: null, valid_until: '2027-12-31', expired: false,
  verification_status: 'UNVERIFIED', coverage_requires_manual_confirmation: true,
};

const aPlan: Schema<'HmoPlanResource'> = {
  id: 'plan1', hmo_id: HMO, name: 'Sample Gold', code: null, category: null, coverage_type: null, effective_from: null, effective_until: null,
  consultation_limit: null, copay_rule: null, loa_required: null, eligibility_notes: null, verification_status: 'VERIFIED', benefits: [],
};
const aCandidate: Data<'/hmos/match', 'post'>['candidates'][number] = {
  hmo_id: HMO, name: 'Sample Health HMO', level: 3, score: 0.9, band: 'STRONG', reason: 'name', regulator_not_listed: false,
};

export async function mockHmo(page: Page, { empty = false }: { empty?: boolean } = {}): Promise<void> {
  await page.route(/\/api\/v1\/patients\/me\/hmo-memberships(\?.*)?$/, (route) =>
    route.fulfill(route.request().method() === 'POST' ? reply<Card>(saved, 201) : reply<Card[]>(empty ? [] : [saved])),
  );
  await page.route(/\/api\/v1\/patients\/me\/hmo-memberships\/[^/?]+$/, (route) => route.fulfill(reply<Card>(saved)));
  await page.route(/\/api\/v1\/search\/hmos(\?.*)?$/, (route) => route.fulfill(reply<Data<'/search/hmos'>>([{ id: HMO, name: 'Sample Health HMO', organization_type: 'HMO', regulator_not_listed: false }])));
  await page.route(/\/api\/v1\/hmos\/[^/]+\/plans$/, (route) => route.fulfill(reply<Data<'/hmos/{id}/plans'>>([aPlan])));
  await page.route(/\/api\/v1\/hmos\/match$/, (route) => route.fulfill(reply<Data<'/hmos/match', 'post'>>({ normalized: { name: 'x', match_key: 'x' }, outcome: 'CANDIDATES', candidates: [aCandidate] })));
  await page.route(/\/api\/v1\/hmos\/submissions$/, (route) => route.fulfill(reply<Data<'/hmos/submissions', 'post'>>({ outcome: 'SUBMITTED', created: true, hmo: null, submission: { id: 'sub1', name: 'Sample Health', status: 'PENDING', resolved_hmo: null, created_at: '2026-11-18T01:00:00Z' }, candidates: [] }, 201)));
}

/** The doctor's own acceptance rows (7M-4): a small state machine, so a sent or ended row shows on the next read. */
export async function mockAcceptances(page: Page): Promise<{ bodies: Record<string, unknown>[] }> {
  const state = { bodies: [] as Record<string, unknown>[] };
  const row = (over: Partial<Schema<'AcceptanceResource'>>): Schema<'AcceptanceResource'> => ({
    id: 'ac1', doctor_id: 'doc1', doctor_name: 'Dr. Ana Reyes', clinic_name: null, location_name: null, clinic_location_id: null, consultation_type: 'ONLINE',
    hmo: { id: HMO, name: 'Sample Health HMO', regulator_not_listed: false }, plan: null, loa_required: true, effective_from: '2026-01-15', effective_until: null,
    expired: false, verification_status: 'VERIFIED', review_note: null, ...over,
  });
  let rows = [row({}), row({ id: 'ac2', effective_from: '2026-02-01', verification_status: 'REJECTED', review_note: 'The agreement could not be checked.' })];
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos\/records$/, (route) => route.fulfill(reply<Data<'/doctors/{doctorId}/accepted-hmos/records'>>(rows)));
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos$/, (route) => {
    const body = route.request().postDataJSON() as { effective_from: string };
    state.bodies.push(body);
    const created = row({ id: 'ac3', effective_from: body.effective_from, verification_status: 'SELF_REPORTED', loa_required: null });
    rows = [...rows, created];
    return route.fulfill(reply<Data<'/doctors/{doctorId}/accepted-hmos', 'post'>>(created, 201));
  });
  await page.route(/\/api\/v1\/doctors\/doc1\/accepted-hmos\/ac\d$/, (route) => {
    const id = route.request().url().split('/').pop();
    rows = rows.map((r) => (r.id === id ? { ...r, verification_status: 'EXPIRED' } : r));
    return route.fulfill(reply<Data<'/doctors/{doctorId}/accepted-hmos/{id}', 'delete'>>({}));
  });
  return state;
}
