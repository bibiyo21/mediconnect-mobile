/**
 * The patient's visits (own and dependents'). Every value is the server's answer: fees, states, what may be done and
 * what cancelling would do. Visits stay in memory only.
 */
import type { components } from '@mediconnect/api-client';
import { clockSkew } from '@/features/booking/api';
import { take } from '@/features/walkins/api';
import { api, prepareWrites } from '@/lib/api';

export type Appointment = components['schemas']['AppointmentResource'];
/** `skew`: server clock minus this device's, from the read's `Date` header (0 or absent when it cannot be read). */
export type AppointmentDetail = components['schemas']['AppointmentDetailResource'] & { skew?: number };
export type CancelBody = components['schemas']['CancelAppointmentRequest'];

export type VisitView = 'upcoming' | 'past';
/** `boundary` is fixed by the first page, so "Show more" continues the same list. */
export type VisitPageParam = { boundary: string; cursor?: string } | null;
/** `skew`: as on `AppointmentDetail`. */
export type VisitPage = { items: Appointment[]; next: VisitPageParam; skew?: number };

/** A visit that has just started stays under Upcoming, where the patient looks for the reference code at the clinic. */
const STARTED_LOOKBACK_MS = 2 * 60 * 60 * 1000;

export async function fetchVisits(view: VisitView, param: VisitPageParam): Promise<VisitPage> {
  const boundary = param?.boundary ?? new Date(Date.now() - STARTED_LOOKBACK_MS).toISOString();
  const range = view === 'upcoming' ? { from: boundary } : { to: boundary, order: 'desc' as const };
  const result = await api.GET('/appointments', { params: { query: { ...range, cursor: param?.cursor } } });
  const items = take<Appointment[]>(result);
  const meta = (result.data as { meta?: { next_cursor?: string | null } | string } | undefined)?.meta;
  const cursor = typeof meta === 'object' ? meta.next_cursor : null;
  return { items, next: cursor ? { boundary, cursor } : null, skew: clockSkew(result.response?.headers.get('date'), Date.now()) };
}

/** The signed-in doctor's own appointments in [from, to), soonest first. */
export async function fetchDoctorAppointments(from: string, to: string, cursor?: string): Promise<{ items: Appointment[]; next: string | null }> {
  const result = await api.GET('/appointments', { params: { query: { as: 'doctor', from, to, cursor } } });
  const items = take<Appointment[]>(result);
  const meta = (result.data as { meta?: { next_cursor?: string | null } | string } | undefined)?.meta;
  return { items, next: typeof meta === 'object' ? (meta.next_cursor ?? null) : null };
}

export async function fetchVisit(id: string): Promise<AppointmentDetail> {
  const result = await api.GET('/appointments/{id}', { params: { path: { id } } });
  return { ...take<AppointmentDetail>(result), skew: clockSkew(result.response?.headers.get('date'), Date.now()) };
}

/** Bookings of the signed-in doctor that wait for an answer, soonest visit first. */
export async function fetchWaiting(cursor?: string): Promise<{ items: Appointment[]; next: string | null }> {
  const result = await api.GET('/appointments', { params: { query: { as: 'doctor', status: 'PENDING_CONFIRMATION', cursor } } });
  const items = take<Appointment[]>(result);
  const meta = (result.data as { meta?: { next_cursor?: string | null } | string } | undefined)?.meta;
  return { items, next: typeof meta === 'object' ? (meta.next_cursor ?? null) : null };
}

/** Approve or decline; the server takes no body. */
export async function answerBooking(id: string, answer: 'approve' | 'decline', idempotencyKey: string): Promise<void> {
  await prepareWrites();
  const params = { path: { id }, header: { 'Idempotency-Key': idempotencyKey } };
  take(answer === 'approve' ? await api.POST('/appointments/{id}/approve', { params }) : await api.POST('/appointments/{id}/decline', { params }));
}

export async function cancelVisit(id: string, body: CancelBody, idempotencyKey: string): Promise<void> {
  await prepareWrites();
  take(await api.POST('/appointments/{id}/cancel', { body, params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } } }));
}

export async function moveVisit(id: string, reservationId: string, idempotencyKey: string): Promise<Appointment> {
  await prepareWrites();
  return take<Appointment>(await api.POST('/appointments/{id}/reschedule', { body: { reservation_id: reservationId }, params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } } }));
}

export async function answerProposal(id: string, proposalId: string, answer: 'accept' | 'decline', idempotencyKey: string): Promise<Appointment> {
  await prepareWrites();
  const params = { path: { id, proposalId }, header: { 'Idempotency-Key': idempotencyKey } };
  return take<Appointment>(
    answer === 'accept'
      ? await api.POST('/appointments/{id}/reschedule-proposals/{proposalId}/accept', { params })
      : await api.POST('/appointments/{id}/reschedule-proposals/{proposalId}/decline', { params }),
  );
}

/** Records the agreement only: nothing is charged and the visit does not change. */
export async function consentSelfPay(coverageId: string, acceptedFee: number, idempotencyKey: string): Promise<void> {
  await prepareWrites();
  take(await api.POST('/hmos/coverage-checks/{id}/self-pay-consent', {
    body: { consent: true, accepted_fee_amount: acceptedFee },
    params: { path: { id: coverageId }, header: { 'Idempotency-Key': idempotencyKey } },
  }));
}

export const visitKeys = {
  all: ['appointments'] as const,
  list: (view: VisitView) => ['appointments', 'list', view] as const,
  doctor: (from: string) => ['appointments', 'doctor', from] as const,
  waiting: ['appointments', 'waiting'] as const,
  one: (id: string) => ['appointments', 'one', id] as const,
};
