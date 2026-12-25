import { api } from '@/lib/api';
import { fetchVisits } from '../api';
import { freeCancelText } from '../copy';
import { answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

it('words the free cancellation from the server’s answer, not the phone’s clock', () => {
  const base = { refund_request_amount: null, free_cancel_until: '2000-01-01T00:00:00Z' };
  expect(freeCancelText({ ...base, refund_eligibility: 'FULL' })).toMatch(/is open until/);
  expect(freeCancelText({ ...base, refund_eligibility: 'NONE', free_cancel_until: '2099-01-01T00:00:00Z' })).toMatch(/ended on/);
  expect(freeCancelText({ ...base, refund_eligibility: null })).toBeNull();
});

it('Upcoming starts two hours back and Past ends there', async () => {
  jest.useFakeTimers({ now: Date.parse('2030-01-15T10:00:00Z') });
  const get = jest.spyOn(api, 'GET').mockResolvedValue(answered<Data<'/appointments'>>([]));
  await fetchVisits('upcoming', null);
  await fetchVisits('past', null);
  const query = (n: number) => (get.mock.calls[n] as unknown as [string, { params: { query: object } }])[1].params.query;
  expect(query(0)).toMatchObject({ from: '2030-01-15T08:00:00.000Z' });
  expect(query(1)).toMatchObject({ to: '2030-01-15T08:00:00.000Z', order: 'desc' });
  jest.useRealTimers();
});
