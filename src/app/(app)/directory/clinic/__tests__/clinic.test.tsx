/** The number "Call" dials, and closures of branches the page does not list. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import * as api from '@/features/directory/api';
import ClinicScreen from '../[id]';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useLocalSearchParams: () => ({ id: 'c1' }) }));
jest.mock('@/components/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});
jest.mock('@/features/directory/api', () => ({ ...jest.requireActual('@/features/directory/api'), fetchClinic: jest.fn(), fetchClinicDoctors: jest.fn() }));

const closure = { date: '2030-01-25', is_closed: true, special_opens_at: null, special_closes_at: null };

it('dials digits and "+" only, and hides a closure of an unlisted branch', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  jest.mocked(api.fetchClinicDoctors).mockResolvedValue([]);
  jest.mocked(api.fetchClinic).mockResolvedValue({
    id: 'c1', name: 'Sample Clinic', slug: 's', description: null, organization_name: 'Sample Group', locations: [{ id: 'loc1', name: 'Makati branch', address_line1: '1 Sample Street', address_line2: null, barangay: null, city: 'Makati', province: null, postal_code: null, latitude: null, longitude: null, timezone: 'Asia/Manila', phone: '+63 (2) 8123-4567', hospital_name: null, operating_hours: [], services: [] }],
    upcoming_closures: [{ ...closure, clinic_location_id: 'hidden', name: 'Renovation' }, { ...closure, clinic_location_id: null, name: 'Holiday' }],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><ClinicScreen /></QueryClientProvider>);

  await fireEvent.press(await screen.findByText('Call +63 (2) 8123-4567'));
  expect(open).toHaveBeenCalledWith('tel:+63281234567');
  expect(screen.getByText(/Holiday/)).toBeTruthy();
  expect(screen.queryByText(/Renovation/)).toBeNull();
});
