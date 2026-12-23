/** Signed-in change of password. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { api } from '@/lib/api';
import ChangePassword from '../change-password';

let mockOffline = false;
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline }));
jest.mock('@/lib/api', () => ({ api: { POST: jest.fn() }, prepareWrites: jest.fn(async () => undefined), session: {} }));
jest.mock('@/lib/tabs', () => ({ tellOtherTabs: jest.fn() }));

const post = jest.mocked(api.POST);
const respond = (status: number, errors: Record<string, string[]> = {}) =>
  (status < 300
    ? { data: { success: true, data: null }, response: new Response(null, { status }) }
    : { error: { success: false, code: 'X', message: 'Nope.', errors }, response: new Response(null, { status }) }) as never;

const fill = async (current = 'old-password-1', next = 'new-password-2') => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('Current password'), current);
    fireEvent.changeText(screen.getByLabelText('New password'), next);
    fireEvent.changeText(screen.getByLabelText('Confirm new password'), next);
  });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Change password' })); });
};

const open = async () => { await render(<QueryClientProvider client={new QueryClient()}><View><ChangePassword /></View></QueryClientProvider>); };

beforeEach(async () => {
  jest.clearAllMocks();
  mockOffline = false;
  await open();
});
afterEach(async () => { await cleanup(); });

it('sends the three fields and says other devices were signed out', async () => {
  post.mockResolvedValue(respond(200));
  await fill();
  expect(await screen.findByText('Your password was changed. Your other devices were signed out.')).toBeTruthy();
  expect(post.mock.calls[0]).toEqual(['/auth/change-password', { body: { current_password: 'old-password-1', password: 'new-password-2', password_confirmation: 'new-password-2' } }]);
});

it('refuses the password in use before sending', async () => {
  await fill('old-password-1', 'old-password-1');
  expect(await screen.findByText('Choose a password you are not using now.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('puts a wrong current password on its field', async () => {
  post.mockResolvedValue(respond(422, { current_password: ['The password is incorrect.'] }));
  await fill();
  expect(await screen.findByText('The password is incorrect.')).toBeTruthy();
});

it.each([['no network', () => Promise.reject(new TypeError('offline'))], ['a server error', () => Promise.resolve(respond(500))]])(
  'after %s it claims neither outcome and empties the form, so one press cannot repeat it',
  async (_name, answer) => {
    post.mockImplementation(answer as never);
    await fill();
    expect(await screen.findByText(/may or may not have changed/)).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Change password' })); });
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it('offline: says so and sends nothing', async () => {
  await cleanup();
  mockOffline = true;
  await open();
  await fill();
  expect(screen.getByText(/You are offline/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
