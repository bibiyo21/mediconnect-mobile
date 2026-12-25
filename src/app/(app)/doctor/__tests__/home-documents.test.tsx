/** The way to the licence documents from the doctor home. Synthetic data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import DoctorHome from '../index';
import { aDoctorProfile } from '../../../../../testing/contract';
import type { Schema } from '../../../../../testing/contract';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Link: () => null }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <V>{children}</V> };
});
jest.mock('@/features/doctors/api', () => ({ ...jest.requireActual('@/features/doctors/api'), fetchMyDoctorProfile: jest.fn() }));
jest.mock('@/lib/api', () => ({ session: { epoch: 1 }, api: {}, prepareWrites: jest.fn() }));

it.each<Schema<'MyDoctorProfileResource'>['onboarding_status']>(['REGISTERED', 'UNDER_REVIEW', 'VERIFIED', 'ACTIVE'])('%s: the documents can be reached', async (status) => {
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(aDoctorProfile({ display_name: 'Dr. Test Reyes', onboarding_status: status }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><View><DoctorHome /></View></QueryClientProvider>);
  await fireEvent.press(await screen.findByRole('button', { name: 'Licence documents' }));
  expect(router.push).toHaveBeenCalledWith('/doctor/documents');
  await cleanup();
  client.clear();
});
