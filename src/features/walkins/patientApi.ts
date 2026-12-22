/**
 * The patient's walk-in calls (increment 5.10): the join preview, joining, the patient's own entries and cancelling.
 * Every value is the server's answer: the app holds no queue order, capacity or window rules. Entries stay in memory
 * only. A patient view carries the entry's own estimate and place; it never lists anyone else.
 */
import type { components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';
import { take, type WalkInEntry } from './api';

export type JoinPreview = components['schemas']['JoinPreviewResource'];

/** What the patient view of an entry holds. Other views carry more fields; the patient app reads only these. */
export interface MyEntry {
  id: string;
  label: string;
  queue_number: number;
  status: WalkInEntry['status'];
  queue_id: string;
  local_date?: string;
  timezone?: string;
  clinic_location_id: string;
  location_name: string | null;
  doctor_profile_id: string | null;
  doctor_name: string | null;
  doctor_service_id: string;
  service_name: string | null;
  fee: { amount: number; currency: string } | null;
  payer_type: 'SELF_PAY' | 'HMO';
  registered_at: string | null;
  arrived_at: string | null;
  /** The clinic's answer for a saved HMO card; null without one. */
  coverage?: { status: 'NOT_CHECKED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED' | 'UNAVAILABLE'; hmo_name: string | null } | null;
  estimate?: {
    position: number;
    min_minutes: number | null;
    max_minutes: number | null;
    is_estimate: boolean;
    may_not_be_served_today: boolean | null;
    wait_status: 'NOT_AVAILABLE_YET' | 'ESTIMATED' | 'UNKNOWN';
  } | null;
}

/** The statuses in which the patient still has a place that matters (the cancel API accepts REGISTERED, WAITING and SKIPPED). */
export const LIVE_STATUSES: readonly MyEntry['status'][] = ['REGISTERED', 'WAITING', 'CALLED', 'IN_CONSULTATION', 'SKIPPED'];
export const CANCELLABLE_STATUSES: readonly MyEntry['status'][] = ['REGISTERED', 'WAITING', 'SKIPPED'];

export interface JoinBody {
  doctorServiceId: string;
  patientProfileId: string;
  payerType: 'SELF_PAY' | 'HMO';
  /** Free text as printed on the card; sent only with HMO. Never verified, never a coverage statement. */
  hmoCardName: string;
  /** A saved card of this patient; sent instead of the typed name, only with HMO. The clinic answers its coverage check. */
  hmoMembershipId?: string;
  acknowledgeLateRisk: boolean;
}

export async function fetchJoinPreview(doctorServiceId: string): Promise<JoinPreview> {
  return take<JoinPreview>(await api.GET('/walk-ins/join-preview', { params: { query: { doctor_service_id: doctorServiceId } } }));
}

/**
 * The privacy notice version is not sent: the server accepts it only from the clinic's own registration, and
 * records the patient's notice at sign-up. Prices, channel and queue number are never sent either.
 */
export async function joinQueue(body: JoinBody, key: string): Promise<MyEntry> {
  await prepareWrites();
  const hmo = body.payerType === 'HMO';
  const payload = {
    doctor_service_id: body.doctorServiceId,
    patient_profile_id: body.patientProfileId,
    payer_type: body.payerType,
    ...(hmo ? (body.hmoMembershipId ? { hmo_membership_id: body.hmoMembershipId } : { hmo_card_name_text: body.hmoCardName.trim() }) : {}),
    ...(body.acknowledgeLateRisk ? { acknowledge_late_risk: true } : {}),
  };
  return take<MyEntry>(await api.POST('/walk-ins', { params: { header: { 'Idempotency-Key': key } }, body: payload }));
}

export async function fetchMyEntry(id: string): Promise<MyEntry> {
  return take<MyEntry>(await api.GET('/walk-ins/{id}', { params: { path: { id } } }));
}

/** Without a location, the same route returns the caller's own entries for today. */
export async function fetchMyEntries(): Promise<MyEntry[]> {
  return take<MyEntry[]>(await api.GET('/walk-ins/queue', {}));
}

export async function cancelMyEntry(id: string, key: string): Promise<MyEntry> {
  await prepareWrites();
  return take<MyEntry>(await api.POST('/walk-ins/{id}/cancel', { params: { path: { id }, header: { 'Idempotency-Key': key } }, body: { reason_code: 'PATIENT_REQUEST' } }));
}
