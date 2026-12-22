/** What a phone sign-out could not finish can arrive after the welcome screen was left (review-6m5c n-1). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import SignIn from '../(auth)/sign-in';
import { RegistrationDraftProvider } from '@/features/auth/RegistrationDraft';
import { session } from '@/lib/api';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock('@/features/auth/api', () => ({ signIn: jest.fn() }));
jest.mock('@/components/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});

it.each([
  ['unconfirmed', /We could not tell our server/],
  ['tokenKept', /could not delete its saved sign-in/],
  ['tokenKeptUnconfirmed', /could not delete your saved sign-in/],
] as const)('says %s on the form too', async (reason, text) => {
  await session.signOut(reason);
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <RegistrationDraftProvider>
        <SignIn />
      </RegistrationDraftProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByText(text)).toBeOnTheScreen();
});
