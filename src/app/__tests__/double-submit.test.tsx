/**
 * The button is off while a form waits, but Enter (Done on a phone keyboard) still submits. A second send would use the
 * same code twice, or drop the first, good answer (verify-signin23 N-2). Synthetic data only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentType } from 'react';
import ChangeContact from '../(app)/contact';
import Mfa from '../(auth)/mfa';
import RegisterContact from '../(auth)/register/contact';
import RegisterVerify from '../(auth)/register/verify';
import ResetPassword from '../(auth)/reset-password';
import ResetPasswordNew from '../(auth)/reset-password/new';
import SignIn from '../(auth)/sign-in';
import * as auth from '@/features/auth/api';

/** The calls by name, for the table below. */
const api: Record<string, unknown> = auth;

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({ kind: 'email' }) }));
jest.mock('expo-network', () => ({ useNetworkState: () => ({ isConnected: true }) }));
jest.mock('@/features/auth/api', () => ({
  signIn: jest.fn(),
  completeMfa: jest.fn(),
  requestRegistrationCode: jest.fn(),
  verifyCode: jest.fn(),
  requestPasswordResetCode: jest.fn(),
  resetPassword: jest.fn(),
  requestContactChangeCode: jest.fn(),
  confirmContactChange: jest.fn(),
}));
jest.mock('@/features/auth/RegistrationDraft', () => {
  const challenge = { challenge_id: 'c1', destination_masked: 'j***@example.test' };
  const draft = { mfaChallengeId: 'm1', contact: 'juan@example.test', challenge, resetContact: 'juan@example.test', resetChallenge: challenge };
  return { useRegistrationDraft: () => ({ draft, update: jest.fn(), reset: jest.fn() }) };
});
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View };
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

/** Presses Enter or Done in `field`, lets the screen draw, and presses it again. */
async function enterTwice(field: string) {
  for (let press = 0; press < 2; press += 1) {
    await fireEvent(screen.getByLabelText(field), 'submitEditing');
    await settle();
  }
}

async function show(Screen: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  );
}

/** Never answers: the request stays on its way. */
const slow = () => new Promise<never>(() => undefined);

beforeEach(() => {
  jest.resetAllMocks();
  for (const call of Object.values(api)) if (jest.isMockFunction(call)) call.mockImplementation(slow);
});

it.each([
  ['sign in', SignIn, { 'Email or mobile number': 'juan@example.test', Password: 'synthetic-pass-1' }, 'Password', 'signIn'],
  ['two-step code', Mfa, { 'Authentication code': '123456' }, 'Authentication code', 'completeMfa'],
  ['registration, asking for the code', RegisterContact, {}, 'Email or mobile number', 'requestRegistrationCode'],
  ['registration, the code', RegisterVerify, { '6-digit code': '123456' }, '6-digit code', 'verifyCode'],
  ['password reset, asking for the code', ResetPassword, {}, 'Email or mobile number', 'requestPasswordResetCode'],
  ['password reset, the new password', ResetPasswordNew, { '6-digit code': '123456', 'New password': 'synthetic-pass-1', 'Confirm new password': 'synthetic-pass-1' }, 'Confirm new password', 'resetPassword'],
  ['contact change, asking for the code', ChangeContact, { 'New email address': 'new@example.test', 'Current password': 'synthetic-pass-1' }, 'Current password', 'requestContactChangeCode'],
] as const)('%s: Enter again while waiting sends nothing more', async (_, Screen, values, field, call) => {
  await show(Screen);
  for (const [label, text] of Object.entries(values)) await type(label, text);

  await enterTwice(field);

  expect(api[call]).toHaveBeenCalledTimes(1);
});

it('contact change, the code: Enter again while waiting sends nothing more', async () => {
  jest.mocked(auth.requestContactChangeCode).mockResolvedValue({ challenge_id: 'c2', destination_masked: 'n***@example.test' } as auth.OtpChallenge);
  await show(ChangeContact);
  await type('New email address', 'new@example.test');
  await type('Current password', 'synthetic-pass-1');
  await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
  await settle();
  await type('6-digit code', '123456');

  await enterTwice('6-digit code');

  expect(auth.confirmContactChange).toHaveBeenCalledTimes(1);
});
