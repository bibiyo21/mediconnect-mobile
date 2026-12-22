import { api } from '@/lib/api';
import { fetchCards } from '../api';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn() }));

const page = (n: number) => ({ data: { success: true, data: Array.from({ length: n }, (_, i) => ({ id: String(i) })), meta: {}, message: null }, response: new Response() });

it('reads every page of cards', async () => {
  const get = api.GET as unknown as jest.Mock;
  get.mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(7));
  expect(await fetchCards()).toHaveLength(107);
  expect(get.mock.calls.map((c) => c[1].params.query.page)).toEqual([1, 2]);
});
