import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { TwoStepRequired } from '../TwoStepRequired';

// The shared Screen reads the navigator; there is none here.
jest.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => false }), useNavigation: () => ({ setOptions: jest.fn() }) }));
jest.mock('expo-network', () => ({ useNetworkState: () => ({ isConnected: true }) }));
jest.mock('../api', () => ({ signOut: jest.fn(), endLimitedSession: jest.fn() }));

it('says how to leave the notice once two-step sign-in is set up', async () => {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <TwoStepRequired setupUrl={null} />
    </QueryClientProvider>,
  );
  expect(screen.getByText('When it is set up, sign out here and sign in again.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
});
