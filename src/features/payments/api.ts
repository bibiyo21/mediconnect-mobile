/**
 * Paying a self-pay visit. The server sets the amount and is the only one that says whether money arrived.
 * No card or wallet details pass through the app: they are typed on the provider's page.
 */
import type { components } from '@mediconnect/api-client';
import { clockSkew } from '@/features/booking/api';
import { take } from '@/features/walkins/api';
import { api, prepareWrites } from '@/lib/api';

export type Payment = components['schemas']['PaymentResource'] & { skew?: number };
export type PaymentMethod = Payment['method'];

/** The visit's current payment; null when none was ever started. */
export async function fetchPayment(appointmentId: string): Promise<Payment | null> {
  const result = await api.GET('/appointments/{id}/payment', { params: { path: { id: appointmentId } } });
  if (result.response.status === 404) return null;
  return { ...take<Payment>(result), skew: clockSkew(result.response.headers?.get('date'), Date.now()) };
}

export async function startPayment(appointmentId: string, method: PaymentMethod, idempotencyKey: string): Promise<Payment> {
  await prepareWrites();
  return take<Payment>(await api.POST('/payments', { body: { payable_type: 'APPOINTMENT', payable_id: appointmentId, method }, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}
