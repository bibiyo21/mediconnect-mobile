/** An unanswered booking: leaving releases the hold first and never books just to find out. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react-native';
import { bookAppointment, holdSlot, releaseHold } from '../api';
import { useBooking } from '../useBooking';
import { anAppointment } from '../../../../testing/contract';

jest.mock('../api', () => ({ bookAppointment: jest.fn(), holdSlot: jest.fn(), releaseHold: jest.fn() }));
jest.mock('@/lib/api', () => ({ session: { mode: 'token', signOut: jest.fn() } }));

const book = jest.mocked(bookAppointment);
const release = jest.mocked(releaseHold);
const body = { reservation_id: 'r1', payer_type: 'SELF_PAY' as const };
const refused = new ApiError(422, { message: 'Invalid.', code: 'VALIDATION_FAILED', errors: { reservation_id: ['This time was used for a booking.'] } });

let flow: ReturnType<typeof useBooking>;
const keep = (next: typeof flow) => { flow = next; };
function Probe({ onFlow }: { onFlow: typeof keep }) {
  onFlow(useBooking(() => undefined));
  return null;
}
let client: QueryClient;

/** A hold, then a booking request that gets no answer. */
async function unanswered() {
  client = new QueryClient();
  await render(<QueryClientProvider client={client}><Probe onFlow={keep} /></QueryClientProvider>);
  await act(() => flow.holdTime('s1', 'p1'));
  book.mockRejectedValueOnce(new TypeError('network'));
  await act(() => flow.book(body, 'Book this time'));
  expect(flow.bookUnknown).toBe(true);
}
const leave = () => act(() => flow.release(flow.hold!, body, 'Book this time'));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(holdSlot).mockResolvedValue({ reservation_id: 'r1', slot_id: 's1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:30:00Z', expires_at: '2030-01-15T00:00:00Z', skew: 0 });
});
afterEach(async () => {
  await cleanup();
  client.clear();
});

it('releases the hold and sends no second booking', async () => {
  await unanswered();
  release.mockResolvedValue();
  await leave();
  expect(release).toHaveBeenCalledWith('r1');
  expect(book).toHaveBeenCalledTimes(1);
  expect(flow.hold).toBeNull();
  expect(flow.message).toMatchObject({ text: expect.stringContaining('did not book it'), top: true });
});

it('shows the booking with the same key when the hold was already booked', async () => {
  await unanswered();
  release.mockRejectedValue(refused);
  book.mockResolvedValueOnce(anAppointment());
  await leave();
  expect(book.mock.calls[1][1]).toBe(book.mock.calls[0][1]);
  expect(flow.booked).toMatchObject({ id: 'ap1' });
});

it('keeps the hold and the unknown state when the release gets no answer', async () => {
  await unanswered();
  release.mockRejectedValue(new TypeError('network'));
  await leave();
  expect(book).toHaveBeenCalledTimes(1);
  expect(flow.hold).not.toBeNull();
  expect(flow.bookUnknown).toBe(true);
});

it('releases a hold that is answered, or was left unanswered, after the screen is gone', async () => {
  for (const lost of [false, true]) {
    jest.clearAllMocks();
    release.mockResolvedValue();
    let answer!: () => void;
    const made = { reservation_id: 'r1', slot_id: 's1', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:30:00Z', expires_at: '2030-01-15T00:00:00Z', skew: 0 };
    jest.mocked(holdSlot).mockReturnValueOnce(new Promise((resolve, reject) => { answer = () => (lost ? reject(new TypeError('network')) : resolve(made)); })).mockResolvedValue(made);
    client = new QueryClient();
    await render(<QueryClientProvider client={client}><Probe onFlow={keep} /></QueryClientProvider>);
    await act(async () => { void flow.holdTime('s1', 'p1'); });
    await cleanup();
    await act(async () => { answer(); await new Promise((r) => setTimeout(r, 0)); });
    expect(release).toHaveBeenCalledWith('r1');
  }
});
