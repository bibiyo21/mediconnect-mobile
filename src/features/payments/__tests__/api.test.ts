/** What a start and a cancel send (6P-1). Synthetic data only. */
import { Platform } from 'react-native';
import { api } from '@/lib/api';
import { cancelPayment, fetchLatestPayment, fetchPayment, startPayment } from '../api';
import { aPayment, answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { POST: jest.fn(), GET: jest.fn() }, prepareWrites: jest.fn(async () => undefined) }));

beforeEach(() => jest.mocked(api.POST).mockResolvedValue(answered<Data<'/payments', 'post'>>(aPayment())));
afterEach(() => jest.restoreAllMocks());

it.each([['ios', 'APP'], ['android', 'APP'], ['web', 'WEB']] as const)('%s asks to be sent back as %s and sends no address', async (os, client) => {
  jest.replaceProperty(Platform, 'OS', os);
  await startPayment('ap1', 'GCASH', 'key-1');
  expect(jest.mocked(api.POST)).toHaveBeenLastCalledWith('/payments', { body: { payable_type: 'APPOINTMENT', payable_id: 'ap1', method: 'GCASH', client }, params: { header: { 'Idempotency-Key': 'key-1' } } });
});

it('a cancel carries its Idempotency-Key', async () => {
  await cancelPayment('p1', 'key-2');
  expect(jest.mocked(api.POST)).toHaveBeenLastCalledWith('/payments/{id}/cancel', { params: { path: { id: 'p1' }, header: { 'Idempotency-Key': 'key-2' } } });
});

it('the latest payment: 404 is "none", not an error', async () => {
  jest.mocked(api.GET).mockResolvedValueOnce({ error: { code: 'NOT_FOUND' }, response: new Response(null, { status: 404 }) } as never);
  await expect(fetchLatestPayment()).resolves.toBeNull();
  expect(jest.mocked(api.GET)).toHaveBeenLastCalledWith('/payments/latest');
});

it('a 404 that is not the API’s own is not "no payment"', async () => {
  for (const read of [() => fetchPayment('ap1'), () => fetchLatestPayment()]) {
    jest.mocked(api.GET).mockResolvedValueOnce({ error: '<html>', response: new Response(null, { status: 404 }) } as never);
    await expect(read()).rejects.toMatchObject({ status: 404 });
  }
});
