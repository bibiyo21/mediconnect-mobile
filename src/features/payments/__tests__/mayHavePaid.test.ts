/** check-fees26 N-3: "nothing was paid" may be said only where the payment read proves it. Synthetic data only. */
import { api } from '@/lib/api';
import { mayHavePaid } from '../mayHavePaid';
import { aPayment, answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn() }));

const get = jest.mocked(api.GET);
const found = (over: Parameters<typeof aPayment>[0]) => answered<Data<'/appointments/{id}/payment'>>(aPayment(over));
const notFound = (error: unknown) => ({ error, response: new Response(null, { status: 404 }) });
const PAID_AT = '2030-01-10T00:00:00Z';

it.each([
  ['money was taken', found({ status: 'PAID', paid_at: PAID_AT }), true],
  ['a refund is recorded', found({ status: 'CANCELLED', refund: { status: 'REQUESTED', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 20000, currency: 'PHP' } } }), true],
  ['finance is checking it', found({ under_review: true }), true],
  ['a proxy answers 404', notFound('<html>'), true],
  ['the payment ended without money', found({ status: 'CANCELLED' }), false],
  ['the API has no payment', notFound({ success: false, code: 'NOT_FOUND' }), false],
])('where %s', async (_, answer, expected) => {
  get.mockResolvedValue(answer as never);
  await expect(mayHavePaid('ap1')).resolves.toBe(expected);
});
