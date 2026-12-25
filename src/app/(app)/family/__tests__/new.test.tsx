/** Idempotency-Key lifecycle of "Add a family member" (review-6m5c m-1). Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { addDependent, fetchDependents } from '@/features/patients/api';
import AddFamilyMember from '../new';
import { aDependent } from '../../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true } }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/patients/api', () => ({ addDependent: jest.fn(), fetchDependents: jest.fn() }));

const add = jest.mocked(addDependent);
const refused = (status: number, errors: Record<string, string[]> = {}) => new ApiError(status, { success: false, message: 'Nope.', errors, code: 'X' } as never);
const tap = async (name: string) => act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
const type = async (label: string, value: string) => act(async () => { fireEvent.changeText(screen.getByLabelText(label), value); });

async function fillIn() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><AddFamilyMember /></View></QueryClientProvider>);
  await type('First name', 'Lia');
  await type('Last name', 'Sample');
  await type('Date of birth', '20180310');
  await act(async () => { fireEvent.press(screen.getByRole('radio', { name: 'Child' })); });
  await act(async () => { fireEvent.press(screen.getByRole('checkbox')); });
}

beforeEach(() => {
  add.mockReset();
  jest.mocked(fetchDependents).mockReset().mockResolvedValue([]);
});
afterEach(async () => { await cleanup(); });

it('a refusal ends the attempt: the corrected form goes with a new key', async () => {
  add.mockRejectedValueOnce(refused(422, { first_name: ['That name is not allowed.'] })).mockResolvedValueOnce(aDependent());
  await fillIn();
  await tap('Add family member');
  expect(await screen.findByText('That name is not allowed.')).toBeTruthy();
  await type('First name', 'Lea');
  await tap('Add family member');
  expect(add).toHaveBeenCalledTimes(2);
  expect(add.mock.calls[1][1]).not.toBe(add.mock.calls[0][1]);
});

it.each([['no answer', new TypeError('Network request failed')], ['a 504', refused(504)]])('after %s the form is locked and only the same request can be sent again', async (_name, failure) => {
  add.mockRejectedValueOnce(failure).mockRejectedValueOnce(refused(429)).mockResolvedValueOnce(aDependent());
  await fillIn();
  await tap('Add family member');
  expect(await screen.findByText(/We do not know whether they were added/)).toBeTruthy();
  expect(screen.getByLabelText('First name').props.editable).toBe(false);
  expect(screen.getByRole('checkbox')).toBeDisabled();
  // Refused before the key was looked at: the outcome is still unknown.
  await tap('Try again');
  expect(screen.getByLabelText('First name').props.editable).toBe(false);
  await tap('Try again');
  expect(add).toHaveBeenCalledTimes(3);
  for (const call of add.mock.calls) expect(call).toEqual(add.mock.calls[0]);
});

it('after an unknown outcome the family list is read again and shown before another add (review-6m5d m-2)', async () => {
  add.mockRejectedValueOnce(refused(504));
  jest.mocked(fetchDependents).mockResolvedValue([aDependent({ id: 'dep1', last_name: 'Sample' })]);
  await fillIn();
  await tap('Add family member');
  expect(await screen.findByText('Your family list now')).toBeTruthy();
  expect(await screen.findByText('Lia Sample')).toBeTruthy();
  expect(screen.getByText(/Check your family list before adding them again/)).toBeTruthy();
});
