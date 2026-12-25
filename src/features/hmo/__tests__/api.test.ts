import { api } from '@/lib/api';
import { fetchCards } from '../api';
import { aCard, answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

jest.mock('@/lib/api', () => ({ api: { GET: jest.fn() }, prepareWrites: jest.fn() }));

const page = (n: number) => answered<Data<'/patients/me/hmo-memberships'>>(Array.from({ length: n }, (_, i) => aCard({ id: String(i) })));

it('reads every page of cards', async () => {
  const get = jest.mocked(api.GET);
  get.mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(7));
  expect(await fetchCards()).toHaveLength(107);
  expect(get.mock.calls.map((c) => (c as unknown as [string, { params: { query: { page: number } } }])[1].params.query.page)).toEqual([1, 2]);
});
