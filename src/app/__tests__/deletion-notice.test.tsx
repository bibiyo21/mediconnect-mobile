/** Phones (review-6m10 m-2): the real session, provider and welcome screen. Synthetic data only. */
import { act, cleanup, render, screen } from '@testing-library/react-native';
import Welcome from '../(auth)/index';
import { SessionProvider } from '@/features/session/SessionProvider';
import { session } from '@/lib/api';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('@/components/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});

const realFetch = globalThis.fetch;
afterEach(async () => {
  await cleanup();
  globalThis.fetch = realFetch;
});

it('a session that runs out over an unanswered deletion warns, and never says "sign in again"', async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: Request) => {
    asked.push(new URL(input.url).pathname.replace('/api/v1', ''));
    if (input.url.endsWith('/auth/refresh')) return new Response('{}', { status: 401 });
    if (input.url.endsWith('/deletion-status')) throw new TypeError('offline');
    return new Response('{}', { status: 401 });
  }) as typeof fetch;
  await render(
    <SessionProvider>
      <Welcome />
    </SessionProvider>,
  );
  await act(async () => { await session.signIn({ access_token: 'synthetic', refresh_token: 'synthetic', device_id: 'd' }); });
  session.deletionReceipt = '00000000-0000-4000-8000-000000000000';
  // Any request at all, for example Home's poll.
  await act(async () => {
    await session.fetch('http://localhost:8000/api/v1/notifications/unread-count');
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(screen.getByText(/We could not confirm that your deletion request was received/)).toBeTruthy();
  expect(screen.queryByText(/sign in again\./)).toBeNull();
  expect(asked.filter((p) => p.endsWith('/deletion-status'))).toHaveLength(1);
});
