/** A write pressed offline fails there and then, beside its button, and is never sent later on reconnect. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import * as auth from '@/features/auth/api';
import * as doctors from '@/features/doctors/api';
import * as patients from '@/features/patients/api';
import { queryClient } from '@/lib/queryClient';
import SignIn from '../(auth)/sign-in';
import ChangeContact from '../(app)/contact';
import DeleteAccount from '../(app)/delete-account';
import DoctorStart from '../(app)/doctor/start';
import Services from '../(app)/doctor/services';
import EditFamilyMember from '../(app)/family/[id]';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'dep1', kind: 'email' }),
}));
jest.mock('@/components/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});
jest.mock('@/features/auth/RegistrationDraft', () => ({ useRegistrationDraft: () => ({ draft: {}, update: jest.fn() }) }));
jest.mock('@/features/auth/api', () => ({ ...jest.requireActual('@/features/auth/api'), signIn: jest.fn(), requestContactChangeCode: jest.fn(), requestAccountDeletion: jest.fn() }));
jest.mock('@/features/doctors/api', () => ({ ...jest.requireActual('@/features/doctors/api'), startDoctorOnboarding: jest.fn(), fetchMyServices: jest.fn(), fetchMyAssignments: jest.fn(), addService: jest.fn(), removeService: jest.fn() }));
jest.mock('@/features/patients/api', () => ({ ...jest.requireActual('@/features/patients/api'), fetchDependent: jest.fn(), removeDependent: jest.fn() }));

const NO_NETWORK = 'We could not reach MediConnect. Check your connection and try again.';
const service = { id: 's1', name: 'Consultation', duration_minutes: 20, is_follow_up: false, consultation_type: 'ONLINE', clinic_location_id: null, fee: { amount: 65000, formatted: '₱650.00' } };

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, networkMode: 'always' }, mutations: { ...queryClient.getDefaultOptions().mutations, gcTime: Infinity } } });
  jest.mocked(patients.fetchDependent).mockResolvedValue({ id: 'dep1', first_name: 'Lia', middle_name: null, last_name: 'Reyes', date_of_birth: '2018-03-10', sex: 'FEMALE', relationship: 'CHILD' } as never);
  jest.mocked(doctors.fetchMyServices).mockResolvedValue([service] as never);
  jest.mocked(doctors.fetchMyAssignments).mockResolvedValue([]);
});
afterEach(async () => {
  await cleanup();
  client.clear();
  onlineManager.setOnline(true);
  jest.resetAllMocks();
});

// The query library reports on a timer.
const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const press = async (name: string, role: 'button' | 'checkbox' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
  });
  await settle();
};

const cases: [string, React.ComponentType, () => jest.Mock, () => Promise<string>, string][] = [
  ['sign in', SignIn, () => auth.signIn as jest.Mock, async () => {
    await type('Email or mobile number', 'patient@example.test');
    await type('Password', 'synthetic-password-1');
    return 'Sign in';
  }, 'Forgot password?'],
  ['contact change', ChangeContact, () => auth.requestContactChangeCode as jest.Mock, async () => {
    await type('New email address', 'new@example.test');
    await type('Current password', 'synthetic-password-1');
    return 'Send code';
  }, 'Current password'],
  ['account deletion', DeleteAccount, () => auth.requestAccountDeletion as jest.Mock, async () => {
    await press('I understand my account will be deleted after 30 days unless I sign in again.', 'checkbox');
    await type('Password', 'synthetic-password-1');
    return 'Delete my account';
  }, 'Enter your password to confirm it is you.'],
  ['doctor registration', DoctorStart, () => doctors.startDoctorOnboarding as jest.Mock, async () => {
    await type('Name patients will see', 'Dr. Ana Santos');
    await press(screen.getByRole('checkbox').props.accessibilityLabel as string, 'checkbox');
    return 'Start registration';
  }, 'For example MD, FPCP'],
  ['family removal', EditFamilyMember, () => patients.removeDependent as jest.Mock, async () => {
    await press('Remove family member');
    return 'Yes, remove Lia';
  }, 'Remove from your account'],
  ['a doctor’s service removal', Services, () => doctors.removeService as jest.Mock, async () => 'Remove', 'New fee for Consultation (₱)'],
];

it.each(cases)('%s offline: said beside the button, sent once, not again on reconnect', async (_, Component, write, fill, above) => {
  write().mockRejectedValue(new TypeError('Network request failed'));
  onlineManager.setOnline(false);
  await render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
  await settle();
  const button = await fill();
  await press(button);
  expect(write()).toHaveBeenCalledTimes(1);
  expect(screen.getByText(NO_NETWORK)).toBeTruthy();
  const tree = JSON.stringify(screen.toJSON());
  const at = tree.indexOf(NO_NETWORK);
  expect(at).toBeGreaterThan(tree.indexOf(above));
  expect(at).toBeLessThan(tree.lastIndexOf(button));
  await act(async () => {
    onlineManager.setOnline(true);
  });
  await settle();
  expect(write()).toHaveBeenCalledTimes(1);
});
