/** HMO card screens: states, masking, removal, and that the typed number stays out of the query cache. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { router } from 'expo-router';
import * as hmoApi from '@/features/hmo/api';
import * as patientsApi from '@/features/patients/api';
import EditHmoCard from '../[id]';
import HmoCards from '../index';
import AddHmoCard from '../new';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false },
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => ({ id: 'c1' }),
}));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/hmo/api', () => ({
  ...jest.requireActual('@/features/hmo/api'),
  fetchCards: jest.fn(), searchHmos: jest.fn(), fetchPlans: jest.fn(), addCard: jest.fn(), updateCard: jest.fn(), removeCard: jest.fn(), matchHmo: jest.fn(), submitHmo: jest.fn(),
}));
jest.mock('@/features/patients/api', () => ({ fetchMyProfile: jest.fn(), fetchDependents: jest.fn() }));

const hmo = hmoApi as unknown as Record<string, jest.Mock>;
const patients = patientsApi as unknown as Record<string, jest.Mock>;

const card = {
  id: 'c1', patient_profile_id: 'd1', hmo: { id: 'h1', name: 'Sample HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null,
  membership_number_masked: '••••4321', member_name: 'Lia Reyes', valid_until: null, expired: false,
};

let client: QueryClient;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function show(ui: React.ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View>{ui}</View></QueryClientProvider>);
  await flush();
}
const tap = async (label: string) => {
  await act(async () => { fireEvent.press(screen.getByLabelText(label)); });
  await flush();
};
const type = async (label: string, value: string) => act(async () => { fireEvent.changeText(screen.getByLabelText(label), value); });

beforeEach(() => {
  jest.clearAllMocks();
  patients.fetchMyProfile.mockResolvedValue({ id: 'p1' });
  patients.fetchDependents.mockResolvedValue([{ id: 'd1', first_name: 'Lia', last_name: 'Reyes' }]);
  hmo.fetchCards.mockResolvedValue([card]);
  hmo.searchHmos.mockResolvedValue([{ id: 'h1', name: 'Sample HMO' }]);
  hmo.fetchPlans.mockResolvedValue([]);
});
afterEach(async () => {
  await cleanup();
  client.clear();
  onlineManager.setOnline(true);
});

describe('HMO card list', () => {
  it('shows a dependent’s card masked, and removes it only after confirmation', async () => {
    hmo.removeCard.mockResolvedValue(undefined);
    await show(<HmoCards />);
    expect(screen.getByText('Card ••••4321')).toBeTruthy();
    expect(screen.getByText('Lia Reyes (for Lia Reyes)')).toBeTruthy();
    await tap('Remove Sample HMO · ••••4321');
    expect(hmo.removeCard).not.toHaveBeenCalled();
    await tap('Yes, remove it');
    expect(hmo.removeCard.mock.calls[0][0]).toBe('c1');
    expect(screen.getByText('The card was removed.')).toBeTruthy();
  });

  it('has empty, error and offline states', async () => {
    hmo.fetchCards.mockResolvedValue([]);
    await show(<HmoCards />);
    expect(screen.getByText('You have no saved HMO cards.')).toBeTruthy();
    await cleanup();

    hmo.fetchCards.mockRejectedValue(new TypeError('network'));
    await show(<HmoCards />);
    expect(screen.getByLabelText('Try again')).toBeTruthy();
    await cleanup();

    onlineManager.setOnline(false);
    await show(<HmoCards />);
    expect(screen.getByText(/You are offline/)).toBeTruthy();
  });
});

describe('adding a card', () => {
  it('keeps the number out of the query and mutation caches, and reuses the key when the answer was lost', async () => {
    hmo.addCard.mockRejectedValueOnce(new TypeError('network')).mockResolvedValue(undefined);
    await show(<AddHmoCard />);
    await screen.findByLabelText('Sample HMO');
    await tap('Sample HMO');
    await type('Card number', 'ZZ99887766');
    await type('Name on the card', 'Ana Reyes');
    await tap('Save card');
    expect(screen.getByText(/We do not know whether the card was saved/)).toBeTruthy();
    const cached = JSON.stringify([client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), client.getMutationCache().getAll().map((m) => m.state)]);
    expect(cached).not.toContain('ZZ99887766');
    await tap('Save card');
    expect(hmo.addCard.mock.calls[1][1]).toBe(hmo.addCard.mock.calls[0][1]);
    expect(hmo.addCard.mock.calls[1][0]).toMatchObject({ patient_profile_id: 'p1', hmo_id: 'h1', membership_number: 'ZZ99887766' });
  });
});

const refusal = (status: number, message: string, errors: Record<string, string[]> = {}) =>
  Object.assign(Object.create(ApiError.prototype), { status, code: 'REFUSED', message, errors });

const fill = async () => {
  await screen.findByLabelText('Sample HMO');
  await tap('Sample HMO');
  await type('Card number', 'ZZ99887766');
  await type('Name on the card', 'Ana Reyes');
};

describe('editing a card', () => {
  it('sends only the patient’s own edit when the card changed elsewhere while the form was open', async () => {
    hmo.fetchCards.mockResolvedValue([{ ...card, valid_until: '2026-12-31' }]);
    hmo.updateCard.mockResolvedValue(undefined);
    await show(<EditHmoCard />);
    hmo.fetchCards.mockResolvedValue([{ ...card, valid_until: '2027-12-31' }]);
    await act(async () => { await client.refetchQueries({ queryKey: ['hmo-cards'] }); });
    await flush();
    await type('Name on the card', 'Lia R. Reyes');
    await tap('Save card');
    expect(hmo.updateCard.mock.calls[0]).toEqual(['c1', { member_name: 'Lia R. Reyes' }]);
  });

  it('shows a refusal and keeps the form', async () => {
    hmo.updateCard.mockRejectedValue(refusal(409, 'This card is used by an upcoming visit.'));
    await show(<EditHmoCard />);
    await type('Name on the card', 'Lia R. Reyes');
    await tap('Save card');
    expect(screen.getByText('This card is used by an upcoming visit.')).toBeTruthy();
  });
});

describe('saving a new card', () => {
  it('saves it for a dependent, and leaves without waiting for the list to reload', async () => {
    hmo.addCard.mockResolvedValue(undefined);
    await show(<AddHmoCard />);
    await tap('Lia Reyes');
    await fill();
    hmo.fetchCards.mockReturnValue(new Promise(() => undefined));
    await tap('Save card');
    expect(hmo.addCard.mock.calls[0][0]).toMatchObject({ patient_profile_id: 'd1', hmo_id: 'h1' });
    expect(router.replace).toHaveBeenCalledWith('/hmo-cards');
    const cached = JSON.stringify([client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), client.getMutationCache().getAll().map((m) => m.state)]);
    expect(cached).not.toContain('ZZ99887766');
  });

  it('shows the server’s refusal of a card already saved', async () => {
    hmo.addCard.mockRejectedValue(refusal(409, 'This card is already saved for this patient.'));
    await show(<AddHmoCard />);
    await fill();
    await tap('Save card');
    expect(screen.getByText('This card is already saved for this patient.')).toBeTruthy();
  });

  it('shows a field error both at the field and beside the button', async () => {
    hmo.addCard.mockRejectedValue(refusal(422, 'Invalid.', { membership_number: ['Check this number.'] }));
    await show(<AddHmoCard />);
    await fill();
    await tap('Save card');
    expect(screen.getAllByText('Check this number.')).toHaveLength(2);
  });

  it('sends an unlisted HMO for review and saves the card against it', async () => {
    hmo.matchHmo.mockResolvedValue({ outcome: 'NO_MATCH', candidates: [] });
    hmo.submitHmo.mockResolvedValue({ outcome: 'SUBMITTED', hmo: null, submission: { id: 's1' } });
    hmo.addCard.mockResolvedValue(undefined);
    await show(<AddHmoCard />);
    await tap('My HMO is not listed');
    await type('HMO name, as written on your card', 'Unlisted Care');
    await tap('Send for review');
    expect(screen.getByText(/It is not a listed or accredited HMO/)).toBeTruthy();
    await type('Card number', 'ZZ99887766');
    await type('Name on the card', 'Ana Reyes');
    await tap('Save card');
    expect(hmo.addCard.mock.calls[0][0]).toMatchObject({ hmo_submission_id: 's1' });
    expect(hmo.addCard.mock.calls[0][0]).not.toHaveProperty('hmo_id');
  });
});

describe('removal failures and removed dependents', () => {
  it('drops a card that was already removed elsewhere', async () => {
    hmo.removeCard.mockRejectedValue(refusal(404, 'Not found.'));
    await show(<HmoCards />);
    await tap('Remove Sample HMO · ••••4321');
    hmo.fetchCards.mockResolvedValue([]);
    await tap('Yes, remove it');
    expect(screen.getByText('That card was already removed.')).toBeTruthy();
    expect(screen.queryByLabelText('Yes, remove it')).toBeNull();
    expect(screen.getByText('You have no saved HMO cards.')).toBeTruthy();
  });

  it('keeps the question and shows any other failure beside it', async () => {
    hmo.removeCard.mockRejectedValue(new TypeError('network'));
    await show(<HmoCards />);
    await tap('Remove Sample HMO · ••••4321');
    await tap('Yes, remove it');
    expect(screen.getByText(/We could not reach MediConnect/)).toBeTruthy();
    expect(screen.getByLabelText('Yes, remove it')).toBeTruthy();
  });

  it('does not show the card of a dependent who is no longer managed', async () => {
    patients.fetchDependents.mockResolvedValue([]);
    await show(<HmoCards />);
    expect(screen.getByText('You have no saved HMO cards.')).toBeTruthy();
  });
});
