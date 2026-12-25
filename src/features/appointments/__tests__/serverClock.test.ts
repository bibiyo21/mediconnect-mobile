/** The server's `Date` header is what the visit and payment screens count with (review-6m5, missing tests). */
import { fetchVisit } from '../api';
import { acceptRule, nextSteps, type Coverage } from '../copy';
import { fetchPayment } from '@/features/payments/api';
import { api } from '@/lib/api';
import { aPayment, anAppointment } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn() }));

const HOUR = 3_600_000;
/** `GET /appointments/{id}` or `/payments/{id}` with a Date header: only the clock is read here. */
const reply = <T,>(data: T, date: number) => ({ data: { success: true, data }, response: new Response(null, { status: 200, headers: { Date: new Date(date).toUTCString() } }) }) as never;

it.each([['visit', fetchVisit, anAppointment()], ['payment', fetchPayment, aPayment()]] as const)('reads the clock difference of the %s from the Date header', async (_, read, body) => {
  jest.mocked(api.GET).mockResolvedValue(reply(body, Date.now() + HOUR));
  const found = await read('ap1');
  expect(Math.abs((found?.skew ?? 0) - HOUR)).toBeLessThan(5_000);
});

it('words the cancellation time of a proposed visit by the server clock, not a slow phone', () => {
  const until = new Date(Date.now() + HOUR).toISOString();
  const visit = { fee: { amount: 65000, currency: 'PHP' }, payer_type: 'SELF_PAY' as const };
  expect(acceptRule(visit, until)).toMatch(/free cancellation applies until/);
  expect(acceptRule({ ...visit, skew: 2 * HOUR }, until)).toMatch(/you cannot cancel for free/);
});

it('does not offer waiting when a blocking reason means it cannot help', () => {
  const coverage = { status: 'UNAVAILABLE', self_pay_consented: false, blocking_reason: null } as Coverage;
  expect(nextSteps(coverage, true, true)).toBe(' You can wait, pay the fee yourself, or cancel.');
  expect(nextSteps({ ...coverage, blocking_reason: { code: 'x', message: 'Card not valid.' } } as Coverage, true, true)).toBe(' You can pay the fee yourself or cancel.');
});
