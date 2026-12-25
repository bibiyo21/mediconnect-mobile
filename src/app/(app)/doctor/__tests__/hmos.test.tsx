/** The doctor's online HMO acceptance screen (review-7m4 m-4, m-5, m-6, n-4). API mocked with synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as api from '@/features/acceptances/api';
import { UNKNOWN_END, UNKNOWN_SAVE } from '@/features/acceptances/copy';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { fetchPlans, searchHmos } from '@/features/hmo/api';
import { focusElement } from '@/features/hmo/focus';
import { useOffline } from '@/features/presence/hooks';
import HmosScreen from '../hmos';
import { aDoctorProfile } from '../../../../../testing/contract';
import type { Schema } from '../../../../../testing/contract';

jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/presence/hooks', () => ({ useOffline: jest.fn() }));
jest.mock('@/features/hmo/focus', () => ({ focusElement: jest.fn() }));
jest.mock('@/features/doctors/api', () => ({ fetchMyDoctorProfile: jest.fn() }));
jest.mock('@/features/hmo/api', () => ({ ...jest.requireActual('@/features/hmo/api'), searchHmos: jest.fn(), fetchPlans: jest.fn() }));
jest.mock('@/features/acceptances/api', () => ({ fetchAcceptances: jest.fn(), addOnlineAcceptance: jest.fn(), endAcceptance: jest.fn() }));

const mocked = jest.mocked(api);
const row = (over: Partial<Schema<'AcceptanceResource'>> = {}): Schema<'AcceptanceResource'> => ({
  id: 'ac1', doctor_id: 'doc1', doctor_name: 'Dr. Test', clinic_name: null, location_name: null, hmo: { id: 'h1', name: 'Sample HMO', regulator_not_listed: false }, plan: null, clinic_location_id: null,
  consultation_type: 'ONLINE', loa_required: null, effective_from: '2026-01-15', effective_until: null, expired: false, verification_status: 'VERIFIED', review_note: null, ...over,
});
const failure = (status: number, message = 'x') => new ApiError(status, { success: false, message, errors: {}, code: 'X' } as never);

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tap = async (el: Parameters<typeof fireEvent.press>[0]) => { await act(async () => { fireEvent.press(el); }); await settle(); };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const endButton = () => button(/^End acceptance of/);
const send = () => tap(button('Send for review'));

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await render(<QueryClientProvider client={client}><View><HmosScreen /></View></QueryClientProvider>);
  await settle();
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useOffline).mockReturnValue(false);
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(aDoctorProfile({ id: 'doc1', onboarding_status: 'VERIFIED' }));
  jest.mocked(searchHmos).mockResolvedValue([{ id: 'h1', name: 'Sample HMO' }]);
  jest.mocked(fetchPlans).mockResolvedValue([]);
  mocked.fetchAcceptances.mockResolvedValue([row()]);
});
afterEach(async () => { await cleanup(); });

describe('ending a row', () => {
  it('a row waiting for review is withdrawn, not taken away from patients', async () => {
    mocked.fetchAcceptances.mockResolvedValue([row({ verification_status: 'SELF_REPORTED' })]);
    await renderScreen();
    await tap(endButton());
    expect(screen.getByText('This withdraws your request for Sample HMO. Patients do not see it now.')).toBeTruthy();
  });

  it('moves focus to the question, back to the button, then to the result, which sits in the row', async () => {
    mocked.endAcceptance.mockResolvedValue(undefined);
    await renderScreen();
    await tap(endButton());
    expect(focusElement).toHaveBeenCalledTimes(1);
    await tap(button('Keep it'));
    expect(focusElement).toHaveBeenCalledTimes(2);
    await tap(endButton());
    await tap(button('Yes, end acceptance'));
    expect(focusElement).toHaveBeenCalledTimes(4);
    const text = JSON.stringify(screen.toJSON());
    expect(text.indexOf('The acceptance was ended.')).toBeGreaterThan(text.indexOf('Your online acceptance'));
  });

  it('shows the row as ended without waiting for the list', async () => {
    mocked.endAcceptance.mockResolvedValue(undefined);
    await renderScreen();
    mocked.fetchAcceptances.mockReturnValue(new Promise(() => {}));
    await tap(endButton());
    await tap(button('Yes, end acceptance'));
    expect(screen.getByText('Ended. Patients do not see it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yes, end acceptance' })).toBeNull();
  });

  it.each([
    ['a lost answer', new TypeError('Failed to fetch'), UNKNOWN_END],
    ['a refusal', failure(409, 'It was already ended.'), 'It was already ended.'],
  ])('%s says so and reads the list again', async (_name, error, text) => {
    mocked.endAcceptance.mockRejectedValue(error);
    await renderScreen();
    await tap(endButton());
    await tap(button('Yes, end acceptance'));
    expect(screen.getByText(text)).toBeTruthy();
    expect(mocked.fetchAcceptances).toHaveBeenCalledTimes(2);
  });
});

describe('sending an HMO', () => {
  const choose = async () => tap(await screen.findByRole('radio', { name: 'Sample HMO' }));

  it('says what is missing beside the button', async () => {
    await renderScreen();
    await send();
    expect(screen.getByText('Not sent. Choose the HMO.')).toBeTruthy();
  });

  it('a lost answer is sent again with the same key, and a change takes a new one', async () => {
    mocked.addOnlineAcceptance.mockRejectedValue(new TypeError('Failed to fetch'));
    await renderScreen();
    await choose();
    await send();
    expect(screen.getByText(UNKNOWN_SAVE)).toBeTruthy();
    await send();
    await tap(screen.getByRole('radio', { name: 'Required' }));
    await send();
    const [first, second, third] = mocked.addOnlineAcceptance.mock.calls;
    expect(second[2]).toBe(first[2]);
    expect(third[2]).not.toBe(first[2]);
  });

  it('a refusal is shown in the words of the server', async () => {
    mocked.addOnlineAcceptance.mockRejectedValue(failure(409, 'You already sent this HMO.'));
    await renderScreen();
    await choose();
    await send();
    expect(screen.getByText('You already sent this HMO.')).toBeTruthy();
  });

  it('the sent row shows and the button is released without waiting for the list', async () => {
    mocked.addOnlineAcceptance.mockResolvedValue(row({ id: 'ac2', verification_status: 'SELF_REPORTED' }));
    await renderScreen();
    mocked.fetchAcceptances.mockReturnValue(new Promise(() => {}));
    await choose();
    await send();
    expect(screen.getByText('Waiting for review. Not verified. Patients do not see it.')).toBeTruthy();
    expect(button('Send for review').props.accessibilityState.busy).toBeFalsy();
  });

  it('cannot be sent while the plans did not load', async () => {
    jest.mocked(fetchPlans).mockRejectedValue(failure(500));
    await renderScreen();
    await choose();
    expect(await screen.findByText('The plans of this HMO did not load.')).toBeTruthy();
    expect(button('Send for review').props.accessibilityState.disabled).toBe(true);
  });
});
