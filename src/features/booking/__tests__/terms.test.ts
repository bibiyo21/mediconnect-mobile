/** Reading the terms: only the API's own 404 means the settings are off; anything else that is not an answer is an error. */
import { ApiError } from '@mediconnect/api-client';
import { api } from '@/lib/api';
import { fetchTerms } from '../terms';
import { answered, someTerms, type Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn(), session: {} }));

const get = jest.mocked(api.GET);
const failed = (status: number, code: string) => ({ error: { success: false, code }, response: new Response(null, { status }) }) as never;
/** A 404 from something between the app and the API. */
const foreign = (error: unknown) => ({ error, response: new Response(null, { status: 404 }) }) as never;

beforeEach(() => get.mockReset());

it('asks for the terms of this hold and payer', async () => {
  get.mockResolvedValue(answered<Data<'/availability/holds/{reservationId}/terms'>>(someTerms()));
  await expect(fetchTerms('r1', 'HMO')).resolves.toMatchObject({ terms_hash: 'hash-1' });
  expect(get).toHaveBeenCalledWith('/availability/holds/{reservationId}/terms', { params: { path: { reservationId: 'r1' }, query: { payer_type: 'HMO' } } });
});

it('is null on the API’s own 404 only', async () => {
  get.mockResolvedValue(failed(404, 'NOT_FOUND'));
  await expect(fetchTerms('r1', 'SELF_PAY')).resolves.toBeNull();
  for (const [status, code] of [[409, 'SLOT_UNAVAILABLE'], [429, 'RATE_LIMITED'], [500, 'SERVER_ERROR'], [403, 'FORBIDDEN']] as const) {
    get.mockResolvedValue(failed(status, code));
    await expect(fetchTerms('r1', 'SELF_PAY')).rejects.toBeInstanceOf(ApiError);
  }
  get.mockRejectedValue(new TypeError('network'));
  await expect(fetchTerms('r1', 'SELF_PAY')).rejects.toBeInstanceOf(TypeError);
});

it('throws on a 404 that is not the API’s answer', async () => {
  for (const body of ['<html><body>Not found</body></html>', '', {}, { message: 'Not found' }, { code: 'NOT_FOUND' }, { success: false }]) {
    get.mockResolvedValue(foreign(body));
    await expect(fetchTerms('r1', 'SELF_PAY')).rejects.toBeInstanceOf(ApiError);
  }
});
