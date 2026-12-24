/** Review B-3: every signed-in screen gives way to the two-step notice. Synthetic data only. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { signOut } from '@/features/auth/api';
import AppLayout from '../_layout';

const mockState: { current: object } = { current: { status: 'signedIn', signOutReason: null } };
jest.mock('@/features/session/useSession', () => ({ useSession: () => mockState.current }));
jest.mock('expo-router', () => {
  const { Text, View } = jest.requireActual('react-native');
  function Stack({ children }: { children: React.ReactNode }) {
    return <View><Text>SIGNED-IN SCREENS</Text>{children}</View>;
  }
  Stack.Screen = function StackScreen() {
    return null;
  };
  return { Stack, router: { push: jest.fn() } };
});
jest.mock('@/components/ui/Screen', () => {
  const { Text, View } = jest.requireActual('react-native');
  return { Screen: function Screen({ title, children }: { title: string; children: React.ReactNode }) { return <View><Text>{title}</Text>{children}</View>; } };
});
jest.mock('@/features/realtime/RealtimeProvider', () => ({ RealtimeProvider: function Provider({ children }: { children: React.ReactNode }) { return children; } }));
jest.mock('@/features/notifications/push', () => ({ registerForPush: async () => undefined }));
jest.mock('@/features/auth/api', () => ({ signOut: jest.fn(), endLimitedSession: jest.fn() }));

const renderLayout = async () => {
  const { QueryClient, QueryClientProvider } = jest.requireActual('@tanstack/react-query');
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity, networkMode: 'always' } } });
  await render(<QueryClientProvider client={client}><AppLayout /></QueryClientProvider>);
};

afterEach(async () => { await cleanup(); jest.resetAllMocks(); mockState.current = { status: 'signedIn', signOutReason: null }; });

it('shows the signed-in screens while nothing is owed', async () => {
  await renderLayout();
  expect(screen.getByText('SIGNED-IN SCREENS')).toBeTruthy();
});

it('replaces them with the notice, the console address and Sign out', async () => {
  mockState.current = { status: 'signedIn', signOutReason: null, mfaOwed: { setupUrl: 'https://console.example.test/mfa/setup' } };
  await renderLayout();
  expect(screen.queryByText('SIGNED-IN SCREENS')).toBeNull();
  expect(screen.getByText('Two-step sign-in')).toBeTruthy();
  expect(screen.getByText(/needs two-step sign-in set up.*clinic console: https:\/\/console\.example\.test/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
});

it('a sign-out that fails says so and can be pressed again', async () => {
  mockState.current = { status: 'signedIn', signOutReason: null, mfaOwed: { setupUrl: null } };
  jest.mocked(signOut).mockRejectedValue(new Error('Network request failed'));
  await renderLayout();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Sign out' })); });
  expect(await screen.findByText(/We could not confirm that you are signed out/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Sign out' })); });
  expect(signOut).toHaveBeenCalledTimes(2);
});
