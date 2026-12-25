/** The join preview's refresh rule: a fixed interval, live or not, until the server says it is not a walk-in service. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react-native';
import { fetchJoinPreview } from '../patientApi';
import { useJoinPreview } from '../patientHooks';
import { aPreview } from '../../../../testing/contract';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: () => ({ live: true, refetchInterval: false }) }));
jest.mock('../patientApi', () => ({ fetchJoinPreview: jest.fn(), fetchMyEntries: jest.fn(), fetchMyEntry: jest.fn() }));

const fetched = jest.mocked(fetchJoinPreview);

function Probe() {
  useJoinPreview('s1');
  return null;
}

const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

async function mount() {
  const client = new QueryClient();
  await render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
  await advance(0);
  return client;
}

let client: QueryClient;
beforeEach(() => { jest.useFakeTimers(); fetched.mockReset(); });
afterEach(async () => {
  await cleanup();
  client.clear();
  jest.useRealTimers();
});

it('refreshes every 60 s even while the socket is live', async () => {
  fetched.mockResolvedValue(aPreview());
  client = await mount();
  await advance(60_000);
  expect(fetched).toHaveBeenCalledTimes(2);
});

it('stops polling after a 422', async () => {
  fetched.mockRejectedValue(new ApiError(422, undefined));
  client = await mount();
  await advance(180_000);
  expect(fetched).toHaveBeenCalledTimes(1);
});
