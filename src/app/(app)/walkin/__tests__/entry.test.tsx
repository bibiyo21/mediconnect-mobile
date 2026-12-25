/**
 * The patient's walk-in entry screen (5.10): every status in plain words, the labelled estimate, the "It's your turn"
 * banner, and the cancel confirm step. API mocked with synthetic data only.
 */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import * as patientApi from '@/features/walkins/patientApi';
import { WALKIN_COVERAGE } from '@/features/walkins/patientCopy';
import EntryScreen from '../[id]';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({ id: 'en1' }) }));
jest.mock('@/components/ui/Screen', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title: string; children: React.ReactNode }) => <V><T accessibilityRole="header">{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/realtime/RealtimeProvider', () => ({ useRealtimeStatus: jest.fn() }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: jest.fn() }));
jest.mock('@/features/walkins/patientApi', () => ({ ...jest.requireActual('@/features/walkins/patientApi'), fetchMyEntry: jest.fn(), cancelMyEntry: jest.fn() }));

const mocked = jest.mocked(patientApi);

function entry(overrides: Partial<patientApi.MyEntry> = {}): patientApi.MyEntry {
  return {
    id: 'en1', label: 'A-07', queue_number: 7, status: 'WAITING', queue_id: 'q1', clinic_location_id: 'loc1', location_name: 'Makati branch',
    doctor_profile_id: 'd1', doctor_name: 'Dr. Test Doctor', doctor_service_id: 's1', service_name: 'Consultation', fee: { amount: 65000, currency: 'PHP' },
    payer_type: 'SELF_PAY', registered_at: '2026-11-28T01:00:00Z', arrived_at: null,
    estimate: { position: 3, min_minutes: 10, max_minutes: 25, is_estimate: true, may_not_be_served_today: false, wait_status: 'ESTIMATED' },
    ...overrides,
  };
}

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const rendered = await render(<QueryClientProvider client={client}><View><EntryScreen /></View></QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return rendered;
}

const tap = async (el: Parameters<typeof fireEvent.press>[0]) => act(async () => { fireEvent.press(el); });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useOffline).mockReturnValue(false);
  jest.mocked(useRealtimeStatus).mockReturnValue({ live: true, refetchInterval: false, statusChanged: false, clearStatusChanged: () => {} });
});
afterEach(async () => { await cleanup(); });

describe('entry screen states', () => {
  it('loading, then a waiting entry: number, place, a range labelled as an estimate, and no promise', async () => {
    mocked.fetchMyEntry.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    expect(screen.getByText('Loading your place')).toBeTruthy();
    await cleanup();

    mocked.fetchMyEntry.mockResolvedValue(entry());
    await renderScreen();
    expect(screen.getByText('Queue number A-07')).toBeTruthy();
    expect(screen.getByText('Place in line: 3')).toBeTruthy();
    expect(screen.getByText('About 10 to 30 min')).toBeTruthy();
    expect(screen.getByText('This is an estimate, not a guarantee.')).toBeTruthy();
    expect(screen.queryByText('You may not be served today.')).toBeNull();
    expect(screen.getByText(/Alerts may not arrive while the app is closed/)).toBeTruthy();
    expect(screen.queryByText("It's your turn")).toBeNull();
  });

  it('shows "You may not be served today" only when the server says so, and no minutes the server withheld', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry({ estimate: { position: 9, min_minutes: null, max_minutes: null, is_estimate: true, may_not_be_served_today: true, wait_status: 'NOT_AVAILABLE_YET' } }));
    await renderScreen();
    expect(screen.getByText('You may not be served today.')).toBeTruthy();
    expect(screen.getByText('No estimate yet.')).toBeTruthy();
    expect(screen.queryByText(/About \d+ to/)).toBeNull();
  });

  it('CALLED shows the foreground banner and no cancel', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry({ status: 'CALLED', estimate: null }));
    await renderScreen();
    expect(screen.getAllByText("It's your turn").length).toBeGreaterThan(0);
    expect(screen.getByText('The clinic has called your number. Please go to the clinic staff now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Leave the queue' })).toBeNull();
  });

  it.each([
    ['REGISTERED', 'You joined the queue'],
    ['IN_CONSULTATION', 'Your consultation is in progress'],
    ['COMPLETED', 'Your visit is complete'],
    ['SKIPPED', 'Your number was skipped'],
    ['NO_SHOW', 'You were marked as not present'],
    ['CANCELLED', 'This place was cancelled'],
  ] as const)('%s reads "%s" in plain words', async (status, headline) => {
    mocked.fetchMyEntry.mockResolvedValue(entry({ status, estimate: null }));
    await renderScreen();
    expect(screen.getByText(headline)).toBeTruthy();
  });

  it('offers cancel only while REGISTERED, WAITING or SKIPPED', async () => {
    for (const [status, cancellable] of [['WAITING', true], ['REGISTERED', true], ['SKIPPED', true], ['IN_CONSULTATION', false], ['COMPLETED', false], ['NO_SHOW', false], ['CANCELLED', false]] as const) {
      mocked.fetchMyEntry.mockResolvedValue(entry({ status, estimate: null }));
      await renderScreen();
      expect(screen.queryByRole('button', { name: 'Leave the queue' }) !== null).toBe(cancellable);
      await cleanup();
    }
  });

  it('a missing entry is an empty state with a way home; a network failure is an error with Try again', async () => {
    mocked.fetchMyEntry.mockRejectedValue(new ApiError(404, { success: false, message: 'x', errors: {}, code: 'NOT_FOUND' } as never));
    await renderScreen();
    expect(screen.getByText('We cannot find this place in a queue. It may have ended.')).toBeTruthy();
    await cleanup();

    mocked.fetchMyEntry.mockRejectedValue(new TypeError('Failed to fetch'));
    await renderScreen();
    expect(screen.getByText(/could not reach MediConnect/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('says so when updates are paused and when the phone is offline, and disables cancel offline', async () => {
    jest.mocked(useRealtimeStatus).mockReturnValue({ live: false, refetchInterval: 30000, statusChanged: false, clearStatusChanged: () => {} });
    mocked.fetchMyEntry.mockResolvedValue(entry());
    await renderScreen();
    expect(screen.getByText(/Updates may be up to 30 seconds late/)).toBeTruthy();
    await cleanup();

    // A finished place does not change any more: no late-updates notice.
    mocked.fetchMyEntry.mockResolvedValue(entry({ status: 'COMPLETED', estimate: null }));
    await renderScreen();
    expect(screen.queryByText(/Updates may be up to/)).toBeNull();
    await cleanup();
    mocked.fetchMyEntry.mockResolvedValue(entry());

    jest.mocked(useOffline).mockReturnValue(true);
    await renderScreen();
    expect(screen.getByText('You are offline. This may be out of date.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Leave the queue' }).props.accessibilityState.disabled).toBe(true);
  });
});

describe('cancel', () => {
  it('needs a confirm step: "Keep my place" backs out and sends nothing', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry());
    await renderScreen();
    await tap(screen.getByRole('button', { name: 'Leave the queue' }));
    expect(screen.getByText('Leave the queue?')).toBeTruthy();
    await tap(screen.getByRole('button', { name: 'Keep my place' }));
    expect(mocked.cancelMyEntry).not.toHaveBeenCalled();
    expect(screen.queryByText('Leave the queue?')).toBeNull();
  });

  it('confirming cancels once with a key and shows the cancelled state', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry());
    mocked.cancelMyEntry.mockResolvedValue(entry({ status: 'CANCELLED', estimate: null }));
    await renderScreen();
    await tap(screen.getByRole('button', { name: 'Leave the queue' }));
    await tap(screen.getByRole('button', { name: 'Yes, leave the queue' }));
    expect(mocked.cancelMyEntry).toHaveBeenCalledTimes(1);
    expect(mocked.cancelMyEntry).toHaveBeenCalledWith('en1', expect.any(String));
    expect(screen.getByText('This place was cancelled')).toBeTruthy();
  });

  it('a refused cancel shows a plain message and keeps the screen', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry());
    mocked.cancelMyEntry.mockRejectedValue(new ApiError(409, { success: false, message: 'x', errors: { status: ['CALLED'] }, code: 'INVALID_STATE_TRANSITION' } as never));
    await renderScreen();
    await tap(screen.getByRole('button', { name: 'Leave the queue' }));
    await tap(screen.getByRole('button', { name: 'Yes, leave the queue' }));
    expect(screen.getByText('This place can no longer be cancelled. It has been refreshed.')).toBeTruthy();
  });

  it('a network failure on cancel reuses the same key on retry', async () => {
    mocked.fetchMyEntry.mockResolvedValue(entry());
    mocked.cancelMyEntry.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(entry({ status: 'CANCELLED', estimate: null }));
    await renderScreen();
    await tap(screen.getByRole('button', { name: 'Leave the queue' }));
    await tap(screen.getByRole('button', { name: 'Yes, leave the queue' }));
    await tap(screen.getByRole('button', { name: 'Yes, leave the queue' }));
    const [first, second] = mocked.cancelMyEntry.mock.calls;
    expect(first[1]).toBe(second[1]);
  });
});

describe('HMO coverage on the place (review-7m4 M-1, m-6)', () => {
  const covered = (status: patientApi.MyEntry['status'], coverage: NonNullable<patientApi.MyEntry['coverage']>['status']) =>
    entry({ status, estimate: null, payer_type: 'HMO', coverage: { status: coverage, hmo_name: 'Sample HMO' } as never });
  const line = () => screen.getByText(/^HMO coverage:/).props.children as string;

  it.each([
    ['CANCELLED', 'REJECTED', 'HMO coverage: the clinic could not confirm it. Ask the clinic about anything still open.'],
    ['COMPLETED', 'PENDING', 'HMO coverage: it was not confirmed. Ask the clinic about anything still open.'],
    ['NO_SHOW', 'NOT_CHECKED', 'HMO coverage: it was not confirmed. Ask the clinic about anything still open.'],
    ['COMPLETED', 'VERIFIED', 'HMO coverage: the clinic had recorded it as confirmed. Ask the clinic about anything still open.'],
  ] as const)('an ended place (%s, %s) promises no place and asks for no card', async (status, coverage, text) => {
    mocked.fetchMyEntry.mockResolvedValue(covered(status, coverage));
    await renderScreen();
    expect(line()).toBe(text);
  });

  it('a skipped place is not promised back', async () => {
    mocked.fetchMyEntry.mockResolvedValue(covered('SKIPPED', 'REJECTED'));
    await renderScreen();
    expect(line()).toBe('HMO coverage: the clinic could not confirm it. You can pay at the clinic yourself.');
  });

  it.each(['REJECTED', 'UNAVAILABLE', 'VERIFIED', 'EXPIRED'] as const)('a live place shows the %s answer', async (coverage) => {
    mocked.fetchMyEntry.mockResolvedValue(covered('WAITING', coverage));
    await renderScreen();
    expect(line()).toBe(WALKIN_COVERAGE[coverage]);
  });
});
