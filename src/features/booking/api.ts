/** Holding a time and booking it (in-person visits). The server decides fees, states and refusals. */
import { unwrap, type components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';

export type Appointment = components['schemas']['AppointmentResource'];
export type BookBody = components['schemas']['BookAppointmentRequest'];
export type HoldBody = components['schemas']['CreateHoldRequest'];
export type Hold = { reservation_id: string; slot_id: string; starts_at: string; ends_at: string; expires_at: string };

/** Server clock minus device clock, from the `Date` header; 0 when it cannot be read (the web build across origins). */
export function clockSkew(date: string | null | undefined, now: number): number {
  const server = Date.parse(date ?? '');
  return Number.isNaN(server) ? 0 : server - now;
}

export async function holdSlot(body: HoldBody, idempotencyKey: string): Promise<Hold & { skew: number }> {
  await prepareWrites();
  const result = await api.POST('/availability/holds', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } });
  return { ...unwrap(result), skew: clockSkew(result.response?.headers.get('date'), Date.now()) };
}

export async function releaseHold(reservationId: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.DELETE('/availability/holds/{reservationId}', { params: { path: { reservationId } } }));
}

export async function bookAppointment(body: BookBody, idempotencyKey: string): Promise<Appointment> {
  await prepareWrites();
  return unwrap(await api.POST('/appointments', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}
