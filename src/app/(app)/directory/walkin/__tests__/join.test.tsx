/**
 * The join-queue screen (5.10): the form, the 409 answers as screens, the late-risk checkbox, and the Idempotency-Key.
 * API mocked with synthetic data only.
 */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { router } from 'expo-router';
import { fetchDependents, fetchMyProfile } from '@/features/patients/api';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { WalkInError } from '@/features/walkins/api';
import * as patientApi from '@/features/walkins/patientApi';
import { fetchCards } from '@/features/hmo/api';
import JoinScreen from '../[serviceId]';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() }, useLocalSearchParams: () => ({ serviceId: 's1' }) }));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: jest.fn() }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: jest.fn() }));
jest.mock('@/features/hmo/api', () => ({ ...jest.requireActual('@/features/hmo/api'), fetchCards: jest.fn() }));
jest.mock('@/features/patients/api', () => ({ fetchMyProfile: jest.fn(), fetchDependents: jest.fn() }));
jest.mock('@/features/walkins/patientApi', () => ({ ...jest.requireActual('@/features/walkins/patientApi'), fetchJoinPreview: jest.fn(), joinQueue: jest.fn() }));

const mocked = patientApi as unknown as Record<string, jest.Mock>;

function preview(overrides: Partial<patientApi.JoinPreview> = {}): patientApi.JoinPreview {
  return {
    doctor_service_id: 's1', service_name: 'Consultation', doctor_name: 'Dr. Test Doctor', clinic_location_id: 'loc1', location_name: 'Makati branch', timezone: 'Asia/Manila',
    local_date: '2026-11-28', state: 'OPEN', state_reason_code: null, accepts_remote_registration: true, remote_refusal_reason_code: null, fee: { amount: 65000, currency: 'PHP' },
    estimate: { min_minutes: 10, max_minutes: 25, is_estimate: true, may_not_be_served_today: false, wait_status: 'ESTIMATED' }, requires_late_risk_acknowledgement: false,
    ...overrides,
  };
}
const entry = { id: 'en1', label: 'A-07' } as patientApi.MyEntry;
const refused = (code: string, extra: Record<string, unknown> = {}) => new WalkInError(409, { success: false, message: 'x', errors: {}, code, ...extra } as never);

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const rendered = await render(<QueryClientProvider client={client}><View><JoinScreen /></View></QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return rendered;
}
const tap = async (el: Parameters<typeof fireEvent.press>[0]) => act(async () => { fireEvent.press(el); });
const join = () => tap(screen.getByRole('button', { name: 'Join queue' }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useOffline).mockReturnValue(false);
  jest.mocked(useRealtimeStatus).mockReturnValue({ live: true, refetchInterval: false, statusChanged: false, clearStatusChanged: () => {} });
  jest.mocked(fetchMyProfile).mockResolvedValue({ id: 'p1', first_name: 'Ana', last_name: 'Reyes' } as never);
  jest.mocked(fetchDependents).mockResolvedValue([{ id: 'p2', first_name: 'Lia', last_name: 'Reyes' }] as never);
  mocked.fetchJoinPreview.mockResolvedValue(preview());
  jest.mocked(fetchCards).mockResolvedValue([]);
});
afterEach(async () => { await cleanup(); });

describe('join form', () => {
  it('shows the fee as paid at the clinic, the estimate as a labelled range, and the HMO line only when HMO is chosen', async () => {
    await renderScreen();
    expect(screen.getByText('Listed fee: ₱650.00.')).toBeTruthy();
    expect(screen.getByText(/Paid at the clinic. Nothing is charged in the app/)).toBeTruthy();
    expect(screen.getByText('About 10 to 30 min')).toBeTruthy();
    expect(screen.getByText('This is an estimate, not a guarantee.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Me (Ana Reyes)' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Lia Reyes' })).toBeTruthy();
    expect(screen.queryByLabelText('HMO name on your card')).toBeNull();
    await tap(screen.getByRole('radio', { name: 'I have an HMO' }));
    expect(screen.getByLabelText('HMO name on your card')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'I have an HMO' }).props.accessibilityHint).toBe('Only the clinic can confirm HMO coverage. The name you type is not checked by MediConnect.');
  });

  it('shows the listed fee from the {amount, currency} wire shape, and no peso figure for another currency', async () => {
    mocked.fetchJoinPreview.mockResolvedValue(preview({ fee: { amount: 120050, currency: 'PHP' } }));
    await renderScreen();
    expect(screen.getByText('Listed fee: ₱1200.50.')).toBeTruthy();
    await cleanup();
    mocked.fetchJoinPreview.mockResolvedValue(preview({ fee: { amount: 65000, currency: 'USD' } }));
    await renderScreen();
    expect(screen.getByText('The clinic will tell you the fee.')).toBeTruthy();
  });

  it('joins yourself with self-pay, then opens the entry', async () => {
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await join();
    expect(mocked.joinQueue).toHaveBeenCalledTimes(1);
    const [body, key] = mocked.joinQueue.mock.calls[0];
    expect(body).toMatchObject({ doctorServiceId: 's1', patientProfileId: 'p1', payerType: 'SELF_PAY' });
    expect(typeof key).toBe('string');
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/walkin/[id]', params: { id: 'en1' } });
  });

  it('joins a dependant', async () => {
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await tap(screen.getByRole('radio', { name: 'Lia Reyes' }));
    await join();
    expect(mocked.joinQueue.mock.calls[0][0]).toMatchObject({ patientProfileId: 'p2' });
  });

  it('HMO needs a card name of at least 2 characters before anything is sent', async () => {
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await tap(screen.getByRole('radio', { name: 'I have an HMO' }));
    await join();
    expect(mocked.joinQueue).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter the HMO name as printed on your card/)).toBeTruthy();
    await act(async () => { fireEvent.changeText(screen.getByLabelText('HMO name on your card'), 'Acme Health'); });
    await join();
    expect(mocked.joinQueue.mock.calls[0][0]).toMatchObject({ payerType: 'HMO', hmoCardName: 'Acme Health' });
  });

  it('the late-risk box appears when the preview asks, blocks joining until ticked, and is then sent', async () => {
    mocked.fetchJoinPreview.mockResolvedValue(preview({ requires_late_risk_acknowledgement: true }));
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await join();
    expect(mocked.joinQueue).not.toHaveBeenCalled();
    expect(screen.getByText('Tick this box to join.')).toBeTruthy();
    await tap(screen.getByRole('checkbox', { name: 'I understand the clinic may not be able to see me today.' }));
    await join();
    expect(mocked.joinQueue.mock.calls[0][0]).toMatchObject({ acknowledgeLateRisk: true });
  });

  it('a late-risk demand from the server (LATE_RISK_ACK_REQUIRED) shows the box and joins with a new key once ticked', async () => {
    mocked.joinQueue.mockRejectedValueOnce(refused('LATE_RISK_ACK_REQUIRED')).mockResolvedValue(entry);
    await renderScreen();
    await join();
    await tap(screen.getByRole('checkbox', { name: 'I understand the clinic may not be able to see me today.' }));
    await join();
    const [first, second] = mocked.joinQueue.mock.calls;
    expect(second[0].acknowledgeLateRisk).toBe(true);
    expect(second[1]).not.toBe(first[1]);
  });

  it('a network failure retries with the same key', async () => {
    mocked.joinQueue.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(entry);
    await renderScreen();
    await join();
    expect(screen.getByText(/could not reach MediConnect/)).toBeTruthy();
    await join();
    const [first, second] = mocked.joinQueue.mock.calls;
    expect(second[1]).toBe(first[1]);
  });

  it('is disabled offline', async () => {
    jest.mocked(useOffline).mockReturnValue(true);
    await renderScreen();
    expect(screen.getByText('You are offline. Connect to join the queue.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join queue' }).props.accessibilityState.disabled).toBe(true);
  });
});

describe('answers that are screens, not errors', () => {
  it.each([
    ['QUEUE_CLOSED', { reason_code: 'closed' }, 'The queue is closed', 'The queue is closed for today.'],
    ['QUEUE_FULL', {}, 'The queue is full', /reached its limit for today/],
    ['QUEUE_NOT_STARTED', {}, 'The queue has not started', /has not checked in yet/],
    ['REGISTRATION_NOT_ALLOWED', { reason_code: 'remote_registration_off' }, 'You cannot join from the app', /registers walk-ins at the desk/],
    ['DAILY_LIMIT_REACHED', { reason_code: 'patients_per_account_per_day' }, 'Daily limit reached', /try again tomorrow/],
  ] as const)('%s shows its own screen with a way back and no join button', async (code, extra, title, text) => {
    mocked.joinQueue.mockRejectedValue(refused(code, extra));
    await renderScreen();
    await join();
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join queue' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to doctor' })).toBeTruthy();
  });

  it('ENTRY_ALREADY_LIVE opens the existing place', async () => {
    mocked.joinQueue.mockRejectedValue(refused('ENTRY_ALREADY_LIVE', { errors: { entry_id: ['en9'] } }));
    await renderScreen();
    await join();
    await tap(screen.getByRole('button', { name: 'View your place' }));
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/walkin/[id]', params: { id: 'en9' } });
  });

  it('a preview that refuses registration is a screen from the start', async () => {
    mocked.fetchJoinPreview.mockResolvedValue(preview({ accepts_remote_registration: false, remote_refusal_reason_code: 'paused', estimate: null }));
    await renderScreen();
    expect(screen.getByText('The queue is paused. New walk-ins cannot join right now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join queue' })).toBeNull();
  });

  it('loading and error states of the preview', async () => {
    mocked.fetchJoinPreview.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    expect(screen.getByText('Checking the queue')).toBeTruthy();
    await cleanup();
    mocked.fetchJoinPreview.mockRejectedValue(new TypeError('Failed to fetch'));
    await renderScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    await cleanup();
    mocked.fetchJoinPreview.mockRejectedValue(new ApiError(422, { success: false, message: 'x', errors: {}, code: 'VALIDATION_FAILED' } as never));
    await renderScreen();
    expect(screen.getByText('This doctor has no walk-in queue here.')).toBeTruthy();
  });
});

describe('a saved HMO card', () => {
  const card = (over: object = {}) => ({
    id: 'c1', patient_profile_id: 'p1', hmo: { id: 'h1', name: 'Sample HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null,
    membership_number_masked: '••••4321', valid_from: null, valid_until: null, ...over,
  });
  const chooseHmo = async () => {
    await tap(screen.getByRole('radio', { name: 'I have an HMO' }));
    // The card list is read only now.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const cardRadio = () => screen.getByRole('radio', { name: 'Sample HMO · ••••4321' });

  it('is offered only for its owner and only while usable on the day', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card({ patient_profile_id: 'p2' }), card({ id: 'c2', valid_until: '2026-11-01' })] as never);
    await renderScreen();
    await chooseHmo();
    expect(screen.queryByRole('radio', { name: /Sample HMO/ })).toBeNull();
    expect(screen.getByLabelText('HMO name on your card')).toBeTruthy();
  });

  it('is sent without a typed name', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card()] as never);
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await chooseHmo();
    await tap(cardRadio());
    await join();
    expect(mocked.joinQueue.mock.calls[0][0]).toMatchObject({ payerType: 'HMO', hmoMembershipId: 'c1' });
  });

  it('a refusal unchooses it, says so and keeps the typed name as a way in', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card()] as never);
    mocked.joinQueue.mockRejectedValue(new WalkInError(422, { success: false, message: 'x', errors: { hmo_membership_id: ['Refused here.'] }, code: 'VALIDATION_FAILED' } as never));
    await renderScreen();
    await chooseHmo();
    await tap(cardRadio());
    await join();
    expect(screen.getByText(/Refused here. You are not in the queue yet/)).toBeTruthy();
    expect(screen.getByLabelText('HMO name on your card')).toBeTruthy();
  });

  it('a card list that fails does not stop the join', async () => {
    jest.mocked(fetchCards).mockRejectedValue(new Error('down'));
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await chooseHmo();
    expect(screen.getByText(/Your saved cards could not load/)).toBeTruthy();
    await act(async () => { fireEvent.changeText(screen.getByLabelText('HMO name on your card'), 'Sample HMO'); });
    await join();
    expect(mocked.joinQueue).toHaveBeenCalledTimes(1);
  });

  it('a typed HMO name does not follow the next person chosen', async () => {
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await chooseHmo();
    await act(async () => { fireEvent.changeText(screen.getByLabelText('HMO name on your card'), 'Sample HMO'); });
    await tap(screen.getByRole('radio', { name: 'Lia Reyes' }));
    expect(screen.getByLabelText('HMO name on your card').props.value).toBe('');
    await join();
    expect(mocked.joinQueue).not.toHaveBeenCalled();
  });

  it('a chosen card does not follow the next person, nor come back with the first', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card()] as never);
    mocked.joinQueue.mockResolvedValue(entry);
    await renderScreen();
    await chooseHmo();
    await tap(cardRadio());
    await tap(screen.getByRole('radio', { name: 'Lia Reyes' }));
    expect(screen.queryByRole('radio', { name: /Sample HMO/ })).toBeNull();
    await tap(screen.getByRole('radio', { name: 'Me (Ana Reyes)' }));
    expect(cardRadio().props.accessibilityState.checked).toBe(false);
  });

  it('a lost answer keeps the key for the same card and takes a new one once the card changes', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card(), card({ id: 'c2', membership_number_masked: '••••9999' })] as never);
    mocked.joinQueue.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(entry);
    await renderScreen();
    await chooseHmo();
    await tap(cardRadio());
    await join();
    await join();
    await tap(screen.getByRole('radio', { name: 'Sample HMO · ••••9999' }));
    await join();
    const [first, second, third] = mocked.joinQueue.mock.calls;
    expect(second[1]).toBe(first[1]);
    expect(third[1]).not.toBe(first[1]);
  });

  it('says why a saved card cannot be used', async () => {
    jest.mocked(fetchCards).mockResolvedValue([card({ valid_until: '2026-11-01' })] as never);
    await renderScreen();
    await chooseHmo();
    expect(screen.getByText('Sample HMO · ••••4321 cannot be used: it has expired by that date.')).toBeTruthy();
  });
});
