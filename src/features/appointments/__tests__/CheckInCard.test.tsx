/** The check-in refresh: a time limit, and focus moves only for the press that found the check-in (review-6m5b n-3, n-4). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { focusElement } from '@/features/hmo/focus';
import type { AppointmentDetail } from '../api';
import { CHECK_IN_UNREAD, CheckInCard } from '../CheckInCard';

jest.mock('@/features/hmo/focus', () => ({ focusElement: jest.fn() }));

const visit = (over: object = {}) =>
  ({ id: 'ap1', status: 'CONFIRMED', reference_code: 'MC-TEST', location: { name: 'x' }, checked_in_at: null, needs_rescheduling: false, ends_at: '2030-01-15T02:00:00Z', ...over }) as unknown as AppointmentDetail;
const arrived = visit({ status: 'CHECKED_IN', checked_in_at: '2030-01-15T01:00:00Z' });
const press = () => act(async () => void fireEvent.press(screen.getByRole('button', { name: 'Refresh check-in status' })));

beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  jest.mocked(focusElement).mockReset();
});

it('stops waiting for a stalled read and says it could not check', async () => {
  await render(<CheckInCard visit={visit()} offline={false} onRefresh={() => new Promise(() => undefined)} />);
  await press();
  await act(() => jest.advanceTimersByTimeAsync(10_000));
  expect(screen.getByText(CHECK_IN_UNREAD)).toBeTruthy();
});

it('a check-in found later by a background read does not move the focus', async () => {
  const onRefresh = async () => visit();
  const view = await render(<CheckInCard visit={visit()} offline={false} onRefresh={onRefresh} />);
  await press();
  await view.rerender(<CheckInCard visit={arrived} offline={false} onRefresh={onRefresh} />);
  expect(focusElement).not.toHaveBeenCalled();
});

it('a check-in found by the press moves the focus to it', async () => {
  const onRefresh = async () => arrived;
  const view = await render(<CheckInCard visit={visit()} offline={false} onRefresh={onRefresh} />);
  await press();
  await view.rerender(<CheckInCard visit={arrived} offline={false} onRefresh={onRefresh} />);
  expect(focusElement).toHaveBeenCalledTimes(1);
});
