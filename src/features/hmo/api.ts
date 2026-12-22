/**
 * The patient's and dependents' HMO cards (/patients/me/hmo-memberships) and the HMO lookups behind the form.
 * The card number is only ever sent: the server returns it masked. Nothing here logs or stores it.
 */
import { unwrap, type components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';

export type Membership = components['schemas']['MembershipResource'];
export type NewCard = components['schemas']['StoreMembershipRequest'];
export type CardChanges = components['schemas']['UpdateMembershipRequest'];
/** `regulator_not_listed`: the official register does not list this HMO; it stays visible but cannot be used to book. */
export type HmoOption = { id: string; name: string; regulator_not_listed?: boolean };
export type MatchResult = { outcome: 'EXACT' | 'CANDIDATES' | 'NO_MATCH'; candidates: { hmo_id: string; name: string; regulator_not_listed?: boolean }[] };
export type SubmitResult = { outcome: 'MATCHED' | 'SUBMITTED'; hmo: HmoOption | null; submission: { id: string } | null };

export async function fetchCards(): Promise<Membership[]> {
  const all: Membership[] = [];
  // Every page: a patient with dependents can hold more than the 100 one page carries.
  for (let page = 1; ; page++) {
    const rows = unwrap(await api.GET('/patients/me/hmo-memberships', { params: { query: { per_page: 100, page } } }));
    all.push(...rows);
    if (rows.length < 100) return all;
  }
}

/** Verified organizations only, matched on names and aliases. An empty `q` lists them by name. */
export async function searchHmos(q: string, signal?: AbortSignal): Promise<HmoOption[]> {
  // The generated type says `string` for this flag; the server sends a boolean.
  return unwrap(await api.GET('/search/hmos', { params: { query: { q: q.trim(), limit: 20 } }, signal })) as unknown as HmoOption[];
}

export async function fetchPlans(hmoId: string): Promise<HmoOption[]> {
  return unwrap(await api.GET('/hmos/{id}/plans', { params: { path: { id: hmoId } } }));
}

export async function matchHmo(input: string): Promise<MatchResult> {
  await prepareWrites();
  return unwrap(await api.POST('/hmos/match', { body: { input } })) as unknown as MatchResult;
}

export async function submitHmo(input: string, idempotencyKey: string): Promise<SubmitResult> {
  await prepareWrites();
  // The generated schema describes only one of the two outcomes, so the shape is read by hand.
  return unwrap(await api.POST('/hmos/submissions', { body: { input }, params: { header: { 'Idempotency-Key': idempotencyKey } } })) as unknown as SubmitResult;
}

export async function addCard(body: NewCard, idempotencyKey: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.POST('/patients/me/hmo-memberships', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}

export async function updateCard(id: string, body: CardChanges): Promise<void> {
  await prepareWrites();
  unwrap(await api.PATCH('/patients/me/hmo-memberships/{id}', { body, params: { path: { id } } }));
}

export async function removeCard(id: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.DELETE('/patients/me/hmo-memberships/{id}', { params: { path: { id } } }));
}

export const cardTitle = (card: Membership) => card.hmo?.name ?? card.submission?.submitted_name ?? 'HMO';

export const cardLabel = (card: Membership) => [cardTitle(card), card.plan?.name, card.membership_number_masked].filter(Boolean).join(' · ');

export const REGULATOR_WARNING = 'The official regulator does not list this HMO at the moment, so it cannot be used for a new booking.';
/** 422 `hmo_not_on_register` on a booking. */
export const NOT_ON_REGISTER = `${REGULATOR_WARNING} Nothing was booked. Choose another card, or pay yourself.`;

export const optionLabel = (hmo: { name: string; regulator_not_listed?: boolean }) => (hmo.regulator_not_listed ? `${hmo.name} (not on the regulator’s list)` : hmo.name);

/** Why a card cannot be used to book, if its HMO is not a usable listed one. Never words it as coverage. */
export function cardWarning(card: Membership): string | null {
  if (card.hmo?.regulator_not_listed) return REGULATOR_WARNING;
  if (card.hmo || !card.submission) return null;
  if (card.submission.pending_review) return 'This HMO is being reviewed. It is not a listed or accredited HMO, so the card cannot be used to book.';
  return card.submission.status === 'REJECTED'
    ? 'This HMO name is not on our list, so the card cannot be used to book.'
    : 'This card is already saved under the listed HMO. Use that one to book.';
}
