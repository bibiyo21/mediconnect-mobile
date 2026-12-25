import { api, session } from '@/lib/api';
import { noPushTokens, registerForPush } from '../push';

jest.mock('@/lib/api', () => {
  const { answered } = jest.requireActual<typeof import('../../../../testing/contract')>('../../../../testing/contract');
  return { api: { POST: jest.fn(async () => answered<import('../../../../testing/contract').Data<'/notifications/device-tokens', 'post'>>({})) }, session: { mode: 'token' } };
});

const source = { getToken: jest.fn(async () => ({ provider: 'FCM' as const, token: 'synthetic-token' })) };
beforeEach(() => jest.clearAllMocks());

it('sends nothing without a push module', async () => {
  expect(await registerForPush(noPushTokens)).toBe(false);
  expect(api.POST).not.toHaveBeenCalled();
});

it('registers the token a source returns, on a phone only', async () => {
  expect(await registerForPush(source)).toBe(true);
  expect(api.POST).toHaveBeenCalledWith('/notifications/device-tokens', { body: { provider: 'FCM', token: 'synthetic-token' } });
  (session as { mode: string }).mode = 'cookie';
  source.getToken.mockClear();
  expect(await registerForPush(source)).toBe(false);
  expect(source.getToken).not.toHaveBeenCalled();
});
