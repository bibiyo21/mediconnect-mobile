/** Holding a time and booking it (in-person visits). The server decides fees, states and refusals. */
import { unwrap, type components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';

export type Appointment = components['schemas']['AppointmentResource'];
export type BookBody = components['schemas']['BookAppointmentRequest'];
export type HoldBody = components['schemas']['CreateHoldRequest'];
export type Hold = { reservation_id: string; slot_id: string; starts_at: string; ends_at: string; expires_at: string };

export async function holdSlot(body: HoldBody, idempotencyKey: string): Promise<Hold> {
  await prepareWrites();
  return unwrap(await api.POST('/availability/holds', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}

export async function releaseHold(reservationId: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.DELETE('/availability/holds/{reservationId}', { params: { path: { reservationId } } }));
}

export async function bookAppointment(body: BookBody, idempotencyKey: string): Promise<Appointment> {
  await prepareWrites();
  return unwrap(await api.POST('/appointments', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}
