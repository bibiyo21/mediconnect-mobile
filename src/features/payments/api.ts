/**
 * Paying a self-pay visit. The server sets the amount and is the only one that says whether money arrived.
 * No card or wallet details pass through the app: they are typed on the provider's page.
 */
import type { components } from '@mediconnect/api-client';
import { clockSkew } from '@/features/booking/api';
import { take } from '@/features/walkins/api';
import { api, prepareWrites } from '@/lib/api';
import { Platform } from 'react-native';

export type Payment = components['schemas']['PaymentResource'] & { skew?: number };
export type PaymentMethod = Payment['method'];

/** "No payment" is only the API's own 404: one from a proxy or firewall says nothing about money. */
const none = (result: { response: Response; error?: unknown }) => result.response.status === 404 && (result.error as { code?: unknown } | undefined)?.code === 'NOT_FOUND';

/** The visit's current payment; null when none was ever started. */
export async function fetchPayment(appointmentId: string): Promise<Payment | null> {
  const result = await api.GET('/appointments/{id}/payment', { params: { path: { id: appointmentId } } });
  if (none(result)) return null;
  return { ...take<Payment>(result), skew: clockSkew(result.response.headers?.get('date'), Date.now()) };
}

/** The payment started last for this person's visits or their dependants' (the return page, when the app lost track of it); null when none. */
export async function fetchLatestPayment(): Promise<Payment | null> {
  const result = await api.GET('/payments/latest');
  if (none(result)) return null;
  return take<Payment>(result);
}

export async function startPayment(appointmentId: string, method: PaymentMethod, idempotencyKey: string): Promise<Payment> {
  await prepareWrites();
  return take<Payment>(await api.POST('/payments', { body: { payable_type: 'APPOINTMENT', payable_id: appointmentId, method, client: Platform.OS === 'web' ? 'WEB' : 'APP' }, params: { header: { 'Idempotency-Key': idempotencyKey } } }));
}

/** Gives up an open payment. It is cancelled only when the server says so (the provider may already have taken the money). */
export async function cancelPayment(paymentId: string, idempotencyKey: string): Promise<Payment> {
  await prepareWrites();
  return take<Payment>(await api.POST('/payments/{id}/cancel', { params: { path: { id: paymentId }, header: { 'Idempotency-Key': idempotencyKey } } }));
}
