/** Account deletion without an answer. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { api } from '@/lib/api';
import DeleteAccount from '../delete-account';

jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/lib/api', () => ({ api: { POST: jest.fn() }, prepareWrites: jest.fn(async () => undefined), session: { epoch: 0, mode: 'token', deletionReceipt: null } }));
jest.mock('@/lib/tabs', () => ({ tellOtherTabs: jest.fn() }));

afterEach(async () => { await cleanup(); });

it('review-6m10 m-4, n-6: says nothing is certain, and the password leaves memory with the screen', async () => {
  jest.mocked(api.POST).mockRejectedValue(new TypeError('offline'));
  const client = new QueryClient();
  await render(<QueryClientProvider client={client}><View><DeleteAccount /></View></QueryClientProvider>);
  await act(async () => {
    fireEvent.press(screen.getByRole('checkbox'));
    fireEvent.changeText(screen.getByLabelText('Password'), 'synthetic-password');
  });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Delete my account' })); });
  expect(await screen.findByText(/Check your email or messages before you sign in again: signing in cancels a deletion/)).toBeTruthy();
  await cleanup();
  await act(() => new Promise((r) => setTimeout(r, 0)));
  expect(client.getMutationCache().getAll()).toEqual([]);
});
