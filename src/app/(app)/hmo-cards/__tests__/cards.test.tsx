/** HMO card screens: states, masking, removal, and that the typed number stays out of the query cache. Synthetic data only. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as hmoApi from '@/features/hmo/api';
import * as patientsApi from '@/features/patients/api';
import HmoCards from '../index';
import AddHmoCard from '../new';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false },
  useFocusEffect: () => undefined,
}));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/hmo/api', () => ({
  ...jest.requireActual('@/features/hmo/api'),
  fetchCards: jest.fn(), searchHmos: jest.fn(), fetchPlans: jest.fn(), addCard: jest.fn(), removeCard: jest.fn(),
}));
jest.mock('@/features/patients/api', () => ({ fetchMyProfile: jest.fn(), fetchDependents: jest.fn() }));

const hmo = hmoApi as unknown as Record<string, jest.Mock>;
const patients = patientsApi as unknown as Record<string, jest.Mock>;

const card = {
  id: 'c1', patient_profile_id: 'd1', hmo: { id: 'h1', name: 'Sample HMO', listed: true }, submission: null, plan: null,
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
