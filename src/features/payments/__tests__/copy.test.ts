import type { Payment } from '../api';
import { goingBack, outcome, refundText, safeLink } from '../copy';

const payment = (over: Partial<Payment> = {}) => ({ method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, status: 'PAID', appointment_status: 'CONFIRMED', refund: null, ...over }) as Payment;

it('opens https links only', () => {
  const link = (url: string | null, type: 'REDIRECT' | 'DEEP_LINK' | 'NONE' = 'REDIRECT') => safeLink({ type, url });
  expect(link('https://fake-gateway.invalid/checkout/x')).toBe('https://fake-gateway.invalid/checkout/x');
  for (const bad of ['http://a.test', 'javascript:alert(1)', 'gcash://pay', 'https://user@evil.test', 'https:///x', ' https://a.test', null]) expect(link(bad)).toBeNull();
  expect(link('https://a.test', 'NONE')).toBeNull();
  expect(safeLink(null)).toBeNull();
});

it('says confirmed only when the server says the visit is', () => {
  expect(outcome(payment()).text).toBe('We received your GCash payment of ₱650.00. Your visit is confirmed.');
  expect(outcome(payment({ appointment_status: 'PENDING_PAYMENT' })).text).toContain('The visit is not confirmed');
  for (const status of ['INITIATED', 'PENDING', 'AUTHORIZED'] as const) expect(outcome(payment({ status, appointment_status: 'PENDING_PAYMENT' })).text).toContain('is not confirmed yet');
  expect(outcome(payment({ status: 'FAILED', appointment_status: 'PENDING_PAYMENT' })).text).toBe('The payment did not go through. Your visit is not confirmed.');
  expect(outcome(payment({ status: 'EXPIRED', appointment_status: 'EXPIRED' })).text).toBe('The payment expired before it was completed.');
  expect(outcome(payment({ appointment_status: 'CANCELLED' })).text).toContain('Contact the clinic about a refund.');
});

it('never calls money returned before the server does', () => {
  const amount = { amount: 65000, currency: 'PHP' };
  const text = (status: NonNullable<Payment['refund']>['status']) => refundText({ status, amount, reason_code: 'PATIENT_CANCELLATION' });
  expect(text('SUCCEEDED')).toBe('₱650.00 was refunded.');
  expect(text('REQUESTED')).toContain('No money has been returned yet.');
  for (const status of ['APPROVED', 'PROCESSING', 'FAILED', 'REJECTED'] as const) expect(text(status)).not.toContain('was refunded');
});

it('money on a cancelled payment is being returned, and confirms nothing', () => {
  const refund = { status: 'PROCESSING' as const, reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 65000, currency: 'PHP' } };
  expect(outcome(payment({ appointment_status: 'PENDING_PAYMENT', refund })).text).toBe('We received your GCash payment of ₱650.00. This payment had been cancelled. It is being returned in full. Your visit is not confirmed.');
  expect(outcome(payment({ status: 'REFUNDED', appointment_status: 'CANCELLED', refund: { ...refund, status: 'SUCCEEDED' } })).text).toContain('₱650.00 was refunded. Your visit is not confirmed.');
  expect(outcome(payment({ refund: { ...refund, status: 'FAILED' } })).text).toBe('We received your GCash payment of ₱650.00. This payment had been cancelled. Returning ₱650.00 did not go through. Contact the clinic.');
});

it('a refund closed with no money is treated as none (D-10e)', () => {
  const closed = payment({ refund: { status: 'CLOSED', reason_code: 'SERVICE_ISSUE', amount: { amount: 0, currency: 'PHP' } } });
  expect(goingBack(closed)).toBe(false);
  expect(outcome(closed).text).toBe(outcome(payment()).text);
  expect(outcome({ ...closed, status: 'FAILED', appointment_status: 'PENDING_PAYMENT' }).text).toBe('The payment did not go through. Your visit is not confirmed.');
});
