/** Reading the terms: 404 means the settings are off; anything else that is not an answer is an error. */
import { ApiError } from '@mediconnect/api-client';
import { api } from '@/lib/api';
import { fetchTerms } from '../terms';
import { answered, someTerms, type Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn(), session: {} }));

const get = jest.mocked(api.GET);
const failed = (status: number, code: string) => ({ error: { code }, response: new Response(null, { status }) }) as never;

beforeEach(() => get.mockReset());

it('asks for the terms of this hold and payer', async () => {
  get.mockResolvedValue(answered<Data<'/availability/holds/{reservationId}/terms'>>(someTerms()));
  await expect(fetchTerms('r1', 'HMO')).resolves.toMatchObject({ terms_hash: 'hash-1' });
  expect(get).toHaveBeenCalledWith('/availability/holds/{reservationId}/terms', { params: { path: { reservationId: 'r1' }, query: { payer_type: 'HMO' } } });
});

it('is null on 404 only', async () => {
  get.mockResolvedValue(failed(404, 'NOT_FOUND'));
  await expect(fetchTerms('r1', 'SELF_PAY')).resolves.toBeNull();
  for (const [status, code] of [[409, 'SLOT_UNAVAILABLE'], [429, 'RATE_LIMITED'], [500, 'SERVER_ERROR'], [403, 'FORBIDDEN']] as const) {
    get.mockResolvedValue(failed(status, code));
    await expect(fetchTerms('r1', 'SELF_PAY')).rejects.toBeInstanceOf(ApiError);
  }
  get.mockRejectedValue(new TypeError('network'));
  await expect(fetchTerms('r1', 'SELF_PAY')).rejects.toBeInstanceOf(TypeError);
});
