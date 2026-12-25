/** Defects D-1 to D-4 of the first live acceptance run (docs/recaps/phase-6/mobile-live-acceptance.md). Synthetic data only. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { Button } from '@/components/ui';
import { fetchDevices } from '@/features/auth/api';
import { searchDoctors } from '@/features/search/api';
import Devices from '../devices';
import Family from '../family';
import Search from '../search';
import type { Schema } from '../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('@/components/ui/Screen', () => {
  const { Text, View: V } = jest.requireActual('react-native');
  return { Screen: ({ children, subtitle }: { children: React.ReactNode; subtitle?: string }) => <V><Text>{subtitle}</Text>{children}</V> };
});
jest.mock('@/features/auth/api', () => ({ fetchDevices: jest.fn(), signOutDevice: jest.fn() }));
jest.mock('@/features/patients/api', () => ({ fetchDependents: jest.fn(async () => []) }));
jest.mock('@/features/search/api', () => ({ ...jest.requireActual('@/features/search/api'), searchDoctors: jest.fn(), suggestSpecialties: jest.fn(async () => []) }));
jest.mock('@/features/search/HmoFilter', () => ({ HmoFilter: () => null }));

let client: QueryClient;
const show = async (node: React.ReactElement) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View>{node}</View></QueryClientProvider>);
  await act(() => new Promise((r) => setTimeout(r, 10)));
};
afterEach(async () => {
  await cleanup();
  client?.clear();
  onlineManager.setOnline(true);
});

it('D-1: a busy button names its spinner', async () => {
  await render(<Button label="Cancel this payment" loading onPress={() => undefined} />);
  expect(screen.root!.queryAll((node) => node.type === 'ActivityIndicator')[0].props.accessibilityLabel).toBe('Cancel this payment');
});

it('D-2: family members does not say that booking is still to come', async () => {
  await show(<Family />);
  expect(screen.getByText(/You can book visits for them\./)).toBeTruthy();
});

it('D-3: a search typed offline says so instead of "Searching…"', async () => {
  jest.mocked(searchDoctors).mockResolvedValue({ doctors: [], found: 0, degraded: false, nextCursor: null });
  onlineManager.setOnline(false);
  await show(<Search />);
  expect(screen.getByText('You are offline. Search results load when you reconnect.')).toBeTruthy();
  expect(screen.queryByText(/Searching/)).toBeNull();
});

it('D-4: each sign-out button names its device', async () => {
  const device: Omit<Schema<'DeviceResource'>, 'id' | 'device_name'> = { platform: 'WEB', created_at: '2026-12-01T01:00:00Z', app_version: null, current: false, last_seen_at: '2026-12-22T01:00:00Z' };
  jest.mocked(fetchDevices).mockResolvedValue([{ ...device, id: 'a', device_name: 'Work laptop' }, { ...device, id: 'b', device_name: null }]);
  await show(<Devices />);
  expect(screen.getByRole('button', { name: /^Sign out this device: Work laptop, last active / })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Sign out this device: Web browser, last active / })).toBeTruthy();
});
