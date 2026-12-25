/**
 * Wiring test for the doctor realtime provider. The shared helper (createRealtime) is real, so its
 * channel-name and event checks run here. The socket transports are faked in jest.setup.ts.
 */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { fetchMe } from '@/features/auth/api';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { walkinKeys } from '@/features/walkins/keys';
import { session } from '@/lib/api';
import { createAppRealtime } from '@/lib/realtime';
import { heldBoardVersions, RealtimeProvider, useRealtimeStatus } from '../RealtimeProvider';

jest.mock('@/features/auth/api', () => ({ fetchMe: jest.fn() }));
jest.mock('@/features/doctors/api', () => ({ fetchMyDoctorProfile: jest.fn() }));
jest.mock('@/lib/api', () => ({ session: { signOut: jest.fn(), mode: 'token' } }));

// The app's config is not under test: the real helper is built with the same options the app passes.
let mockCapturedOptions: { onSubscriptionError?: (channel: string, status: number) => void } = {};
jest.mock('@/lib/realtime', () => ({
  createAppRealtime: jest.fn((options: { onSubscriptionError?: (channel: string, status: number) => void } = {}) => {
    mockCapturedOptions = options;
    const { createRealtime: real } = jest.requireActual('@mediconnect/api-client/realtime');
    return real({
      appKey: 'test-key',
      wsHost: 'realtime.test',
      scheme: 'https',
      authEndpoint: 'https://api.test/api/v1/broadcasting/auth',
      auth: { mode: 'bearer', getToken: () => 'token' },
      onSubscriptionError: options.onSubscriptionError,
    });
  }),
}));

type Fake = {
  stateHandlers: ((state: { current: string }) => void)[];
  joined: string[];
  listens: { channel: string; event: string; handler: (payload: unknown) => void }[];
  subscribedHandlers: { channel: string; handler: () => void }[];
  left: string[];
  disconnects: number;
  constructed: number;
};
const fake = (globalThis as unknown as { __realtimeFake: Fake }).__realtimeFake;

const mockedFetchMe = fetchMe as jest.Mock;
const mockedDoctor = fetchMyDoctorProfile as jest.Mock;
const mutableSession = session as unknown as { mode: 'token' | 'cookie'; signOut: jest.Mock };

function Probe() {
  const { live } = useRealtimeStatus();
  return <Text>{live ? 'live' : 'paused'}</Text>;
}

/** Lets the queries resolve and the effects run inside act. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function setup(roles: string[] = ['DOCTOR']) {
  mockedFetchMe.mockResolvedValue({ id: 'u1', roles });
  mockedDoctor.mockResolvedValue({ id: 'd1' });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const rendered = await render(
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider>
        <Probe />
      </RealtimeProvider>
    </QueryClientProvider>,
  );
  // The user query resolves first (and the doctor profile after it, for a doctor), so wait for the effect to build the socket.
  await waitFor(() => expect(createAppRealtime).toHaveBeenCalled());
  await settle();
  return { unmount: rendered.unmount, invalidate };
}

async function emitState(current: string) {
  await act(async () => {
    for (const handler of fake.stateHandlers) handler({ current });
  });
}

/** The server confirms each named channel (pusher:subscription_succeeded). */
async function confirm(channels: string[] = ['user.u1', 'doctor.d1']) {
  await act(async () => {
    for (const entry of fake.subscribedHandlers) {
      if (channels.includes(entry.channel)) entry.handler();
    }
  });
}

async function goLive() {
  await emitState('connected');
  await confirm();
}

afterEach(async () => {
  // Unmount each tree and let its effects finish before the next test renders.
  await cleanup();
  jest.restoreAllMocks();
});

beforeEach(() => {
  fake.stateHandlers.length = 0;
  fake.joined.length = 0;
  fake.listens.length = 0;
  fake.subscribedHandlers.length = 0;
  fake.left.length = 0;
  fake.disconnects = 0;
  fake.constructed = 0;
  heldBoardVersions.clear();
  mutableSession.mode = 'token';
  jest.clearAllMocks();
});

describe('RealtimeProvider wiring', () => {
  it('subscribes a doctor to user.{id} and doctor.{id}, with no presence- prefix, and the contract events', async () => {
    await setup();
    expect(fake.joined).toEqual(expect.arrayContaining(['user.u1', 'doctor.d1']));
    expect(fake.joined.some((c) => c.startsWith('presence-'))).toBe(false);
    expect(fake.listens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: 'user.u1', event: '.NotificationCreated' }),
        expect.objectContaining({ channel: 'doctor.d1', event: '.WalkInRegistered' }),
        expect.objectContaining({ channel: 'doctor.d1', event: '.WalkInQueueUpdated' }),
      ]),
    );
  });

  it('subscribes a patient to the user channel only, for the notice and walk-in entry hints, and never asks for a doctor profile', async () => {
    await setup(['PATIENT']);
    expect(mockedDoctor).not.toHaveBeenCalled();
    expect(fake.joined).toEqual(['user.u1']);
    expect(fake.listens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: 'user.u1', event: '.NotificationCreated' }),
        expect.objectContaining({ channel: 'user.u1', event: '.WalkInEntryUpdated' }),
      ]),
    );
    expect(fake.listens.some((l) => l.channel.startsWith('doctor.'))).toBe(false);
  });

  it('a patient is live once the user channel alone is confirmed (no doctor channel is counted)', async () => {
    await setup(['PATIENT']);
    await emitState('connected');
    expect(screen.getByText('paused')).toBeTruthy();
    await confirm(['user.u1']);
    expect(screen.getByText('live')).toBeTruthy();
    // A refused channel still pauses.
    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-user.u1', 403));
    expect(screen.getByText('paused')).toBeTruthy();
  });

  it('a doctor is still not live on the user channel alone', async () => {
    await setup();
    await emitState('connected');
    await confirm(['user.u1']);
    expect(screen.getByText('paused')).toBeTruthy();
  });

  it('refetches the entry and the list on every walk-in hint, even with a lower queue_version after a transfer', async () => {
    const { invalidate } = await setup(['PATIENT']);
    const entryHandler = fake.listens.find((l) => l.channel === 'user.u1' && l.event === '.WalkInEntryUpdated')!.handler;
    await act(async () => entryHandler({ entry_id: 'en1', status: 'WAITING', queue_version: 40, occurred_at: 'x' }));

    // Moved to another queue: that queue has far fewer events.
    invalidate.mockClear();
    await act(async () => entryHandler({ entry_id: 'en1', status: 'CALLED', queue_version: 7, occurred_at: 'x' }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-entry', 'en1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-mine'] });
  });

  it('a notice hint reads the doctor earnings again, so a changed payout account is not shown from memory', async () => {
    const { invalidate } = await setup(['DOCTOR']);
    const notice = fake.listens.find((l) => l.channel === 'user.u1' && l.event === '.NotificationCreated')!.handler;
    invalidate.mockClear();
    await act(async () => { notice({ type: 'payouts.account_changed' }); });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['doctor-money'] });
  });

  it('leaves both channels, disconnects and clears held versions on unmount', async () => {
    const { unmount } = await setup();
    heldBoardVersions.set('q1', 3);
    await act(async () => {
      unmount();
    });
    expect(fake.left).toEqual(expect.arrayContaining(['user.u1', 'doctor.d1']));
    expect(fake.disconnects).toBe(1);
    expect(heldBoardVersions.size).toBe(0);
  });

  it('is live only when connected, both channels are confirmed, and no channel was refused', async () => {
    await setup();
    await emitState('connected');
    expect(screen.getByText('paused')).toBeTruthy();

    await confirm(['user.u1']);
    expect(screen.getByText('paused')).toBeTruthy();
    await confirm(['doctor.d1']);
    expect(screen.getByText('live')).toBeTruthy();

    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-doctor.d1', 403));
    expect(screen.getByText('paused')).toBeTruthy();
  });

  it('drops to paused on a socket drop and needs both channels confirmed again after reconnect', async () => {
    const { invalidate } = await setup();
    await goLive();
    expect(screen.getByText('live')).toBeTruthy();

    await emitState('disconnected');
    expect(screen.getByText('paused')).toBeTruthy();

    invalidate.mockClear();
    await emitState('connected');
    // Reconnect refetches what changed while the socket was down.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['presence-me'] });
    expect(screen.getByText('paused')).toBeTruthy();
    await confirm();
    expect(screen.getByText('live')).toBeTruthy();
  });

  it('refetches the walk-in board only when the hint version is not older than the held one, per queue', async () => {
    const { invalidate } = await setup();
    heldBoardVersions.set('q1', 5);
    const doctorHandler = fake.listens.find((l) => l.channel === 'doctor.d1' && l.event === '.WalkInQueueUpdated')!.handler;

    invalidate.mockClear();
    await act(async () => doctorHandler({ queue_id: 'q1', queue_version: 4, clinic_location_id: 'loc' }));
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['walkin-board'] });

    await act(async () => doctorHandler({ queue_id: 'q1', queue_version: 5, clinic_location_id: 'loc' }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-board'] });
    expect(heldBoardVersions.get('q1')).toBe(5);

    invalidate.mockClear();
    await act(async () => doctorHandler({ queue_id: 'other-queue', queue_version: 1, clinic_location_id: 'loc' }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-board'] });
  });

  it('refetches the doctor data when the app returns to the foreground', async () => {
    let onChange: ((next: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (next: string) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const { invalidate } = await setup();
    invalidate.mockClear();
    await act(async () => onChange?.('background'));
    expect(invalidate).not.toHaveBeenCalled();
    await act(async () => onChange?.('active'));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['presence-me'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-board'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['walkin-join-preview'] });
    // The doctor's running consultation: interrupt and resume send no hint (check-clients26 F-8).
    expect(invalidate).toHaveBeenCalledWith({ queryKey: walkinKeys.consultation('c1').slice(0, 1) });
  });

  it('a refusal from the socket that was rebuilt is ignored: the live state is not dropped', async () => {
    await setup();
    const oldClient = mockCapturedOptions;
    const before = fake.constructed;
    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-user.u1', 401));
    await waitFor(() => expect(fake.constructed).toBe(before + 1));
    await settle();

    await goLive();
    expect(screen.getByText('live')).toBeTruthy();

    // The old client is disposed by the rebuild, so its late refusal must not reach the live state.
    await act(async () => oldClient.onSubscriptionError?.('private-doctor.d1', 403));
    expect(screen.getByText('live')).toBeTruthy();
  });

  it('on a 401 channel refusal, checks the session and rebuilds the socket once; a second 401 inside the cooldown does not', async () => {
    await setup();
    const before = fake.constructed;

    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-user.u1', 401));
    await waitFor(() => expect(fake.constructed).toBe(before + 1));
    expect(session.signOut).not.toHaveBeenCalled();

    const constructedNow = fake.constructed;
    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-user.u1', 401));
    await settle();
    expect(fake.constructed).toBe(constructedNow);
  });
});

describe('RealtimeProvider sign-out on a failed session check (V-m1)', () => {
  async function refuseWith401(rejection: unknown) {
    await setup();
    mockedFetchMe.mockRejectedValueOnce(rejection);
    await act(async () => mockCapturedOptions.onSubscriptionError?.('private-user.u1', 401));
    await settle();
  }

  it('cookie mode: a 401 from the session check does not sign out here: it may be late (review-7m4b m-1)', async () => {
    mutableSession.mode = 'cookie';
    await refuseWith401(new ApiError(401, undefined));
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it('token mode: a 401 from the session check does not sign out here (SessionManager decides)', async () => {
    await refuseWith401(new ApiError(401, undefined));
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it('token mode: a transient refresh failure (429, 5xx or offline) keeps the session', async () => {
    await refuseWith401(new ApiError(429, undefined));
    expect(session.signOut).not.toHaveBeenCalled();
  });
});
