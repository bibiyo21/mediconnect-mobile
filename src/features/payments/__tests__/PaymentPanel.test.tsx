/** Paying a self-pay visit: consent, safe retries, and only the server's word on money. Synthetic data only. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import type { AppointmentDetail } from '@/features/appointments/api';
import { WalkInError } from '@/features/walkins/api';
import * as api from '../api';
import { PAY_UNAVAILABLE, PAY_UNKNOWN } from '../copy';
import { POLL_LIMIT, POLL_MS, PaymentPanel } from '../PaymentPanel';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('../api', () => ({ fetchPayment: jest.fn(), startPayment: jest.fn(), cancelPayment: jest.fn() }));

const mocked = jest.mocked(api);
const soon = () => new Date(Date.now() + 600_000).toISOString();
const visit = (over: object = {}) =>
  ({ id: 'ap1', status: 'PENDING_PAYMENT', payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: soon(), allowed_actions: ['pay', 'cancel'], doctor: { id: 'd1' }, ...over }) as unknown as AppointmentDetail;
const payment = (over: object = {}) =>
  ({ under_review: false, can_start_payment: false, cancel_requested: false, id: 'p1', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, status: 'PENDING', appointment_status: 'PENDING_PAYMENT', expires_at: soon(), next_action: { type: 'REDIRECT', url: 'https://fake-gateway.invalid/checkout/x' }, refund: null, ...over }) as unknown as api.Payment;

let client: QueryClient;
const reload = jest.fn();
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mocked.fetchPayment.mockResolvedValue(null);
  reload.mockResolvedValue(undefined);
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  client.clear();
  onlineManager.setOnline(true);
  jest.resetAllMocks();
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));
const show = async (v = visit(), more: { offline?: boolean; blocked?: boolean } = {}) => {
  const tree = (next: AppointmentDetail) => (
    <QueryClientProvider client={client}>
      <PaymentPanel visit={next} offline={more.offline ?? false} reload={reload} blocked={more.blocked ?? false} />
    </QueryClientProvider>
  );
  const view = await render(tree(v));
  await settle();
  return async (next: AppointmentDetail) => {
    await view.rerender(tree(next));
    await settle();
  };
};
const press = async (name: string, role: 'button' | 'radio' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
  });
  await settle();
};
const PAY = 'Continue to pay ₱650.00';

it('starts nothing until the patient chooses how and presses the amount', async () => {
  await show();
  expect(screen.getByText('Amount: ₱650.00')).toBeTruthy();
  expect(screen.getByText(/Time left to pay: about/)).toBeTruthy();
  await press(PAY);
  expect(screen.getByText('Choose how to pay.')).toBeTruthy();
  expect(mocked.startPayment).not.toHaveBeenCalled();
});

it('opens the provider page, then believes only the server', async () => {
  const rerender = await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    return payment();
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(mocked.startPayment).toHaveBeenCalledWith('ap1', 'GCASH', expect.any(String));
  expect(reload).toHaveBeenCalled();
  await press('Open payment page');
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://fake-gateway.invalid/checkout/x', { windowFeatures: 'noopener=yes,noreferrer=yes' });
  // Closed without paying: still open, nothing claimed.
  expect(screen.getByText('Your GCash payment of ₱650.00 is not confirmed yet.')).toBeTruthy();

  mocked.fetchPayment.mockResolvedValue(payment({ status: 'PAID', appointment_status: 'CONFIRMED', next_action: null }));
  await press('Check payment status');
  expect(screen.getByText(/Your visit is confirmed/)).toBeTruthy();
  await rerender(visit({ status: 'CONFIRMED', allowed_actions: ['cancel'], hold_expires_at: null }));
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
  expect(screen.queryByText(/Time left/)).toBeNull();
});

it('retries an unanswered start with the same key, and a new try after a failure with a new one', async () => {
  await show();
  mocked.startPayment.mockRejectedValue(new TypeError('Network request failed'));
  await press('Maya', 'radio');
  await press(PAY);
  expect(screen.getByText(PAY_UNKNOWN)).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'GCash' }).props.accessibilityState.disabled).toBe(true);
  await press('Try again');
  const [first, second] = mocked.startPayment.mock.calls;
  expect(second[2]).toBe(first[2]);

  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment({ method: 'MAYA', status: 'FAILED', next_action: null, can_start_payment: true }));
    return payment({ method: 'MAYA', status: 'FAILED', next_action: null, can_start_payment: true });
  });
  await press('Try again');
  await act(() => client.refetchQueries());
  await settle();
  expect(screen.getByText('The payment did not go through. Your visit is not confirmed.')).toBeTruthy();
  await press(PAY);
  expect(mocked.startPayment.mock.calls[3][2]).not.toBe(first[2]);
});

it.each([
  [new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', message: 'x', reason_code: 'payment_in_progress' }), /another method is already in progress/],
  [new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', message: 'x', reason_code: 'hold_expired' }), /can no longer be paid for/],
  [new WalkInError(503, { code: 'DEPENDENCY_UNAVAILABLE', message: 'x' }), PAY_UNAVAILABLE],
])('says why a payment was refused (%#)', async (error, text) => {
  await show();
  mocked.startPayment.mockRejectedValue(error);
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText(text)).toBeTruthy();
});

it('does not open a link that is not https', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ next_action: { type: 'DEEP_LINK', url: 'gcash://pay' } }));
  await show();
  expect(screen.getByText(/cannot open this payment link/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('offers to book again once the hold is over and nothing was paid', async () => {
  await show(visit({ status: 'EXPIRED', allowed_actions: [], hold_expires_at: '2020-01-01T00:00:00Z' }));
  expect(screen.getByRole('button', { name: 'Book a new time' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});

it('words the refund of a cancelled visit and warns off an open payment on one', async () => {
  const refund = { status: 'REQUESTED', reason_code: 'PATIENT_CANCELLATION', amount: { amount: 65000, currency: 'PHP' } };
  mocked.fetchPayment.mockResolvedValue(payment({ status: 'PAID', appointment_status: 'CANCELLED', next_action: null, refund }));
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.getByText(/waits for staff approval. No money has been returned yet/)).toBeTruthy();
  await cleanup();
  client.clear();
  mocked.fetchPayment.mockResolvedValue(payment({ appointment_status: 'CANCELLED' }));
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.getByText(/Do not pay on the provider's page/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('shows nothing for a cancelled visit that never had a payment', async () => {
  await show(visit({ status: 'CANCELLED', allowed_actions: [] }));
  expect(screen.queryByText('Payment')).toBeNull();
});

it('cannot start offline, and offers nothing beside another open action', async () => {
  await show(visit(), { offline: true });
  expect(screen.getByRole('button', { name: PAY }).props.accessibilityState.disabled).toBe(true);
  await cleanup();
  await show(visit(), { blocked: true });
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});

const STOPPED = /We stopped checking automatically/;
const reads = async (n: number) => {
  for (let i = 0; i < n; i++) await act(() => client.refetchQueries());
  await settle();
};

it('stops automatic checking after its limit, failures included, and starts again on a press or a new payment', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  await reads(POLL_LIMIT - 1);
  expect(screen.queryByText(STOPPED)).toBeNull();
  mocked.fetchPayment.mockRejectedValue(new TypeError('network'));
  await reads(1);
  expect(screen.getByText(STOPPED)).toBeTruthy();
  mocked.fetchPayment.mockResolvedValue(payment());
  await press('Check payment status');
  expect(screen.queryByText(STOPPED)).toBeNull();
  await reads(POLL_LIMIT);
  expect(screen.getByText(STOPPED)).toBeTruthy();
  mocked.fetchPayment.mockResolvedValue(payment({ id: 'p2' }));
  await reads(1);
  expect(screen.queryByText(STOPPED)).toBeNull();
});

it('checks by itself while a payment is open, and again on return to the app', async () => {
  const listeners: ((s: AppStateStatus) => void)[] = [];
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: AppStateStatus) => void) => {
    listeners.push(fn);
    return { remove: jest.fn() };
  }) as never);
  jest.useFakeTimers();
  mocked.fetchPayment.mockResolvedValue(payment());
  const tree = (
    <QueryClientProvider client={client}>
      <PaymentPanel visit={visit()} offline={false} reload={reload} blocked={false} />
    </QueryClientProvider>
  );
  await render(tree);
  await act(() => jest.advanceTimersByTimeAsync(50));
  const before = mocked.fetchPayment.mock.calls.length;
  await act(() => jest.advanceTimersByTimeAsync(13_000));
  expect(mocked.fetchPayment.mock.calls.length).toBe(before + 1);
  await act(async () => listeners.forEach((fn) => fn('active')));
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(mocked.fetchPayment.mock.calls.length).toBe(before + 2);
  await cleanup();
  jest.useRealTimers();
  spy.mockRestore();
});

it('is hidden from someone who is not the payer', async () => {
  mocked.fetchPayment.mockRejectedValue(new WalkInError(403, { code: 'FORBIDDEN', message: 'x' }));
  await show();
  expect(screen.queryByText('Payment')).toBeNull();
});

it('clears the doubt when a read finds the lost start open', async () => {
  await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    throw new TypeError('network');
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.queryByText(PAY_UNKNOWN)).toBeNull();
  expect(screen.getByRole('button', { name: 'Open payment page' })).toBeTruthy();
});

it('keeps the key when the visit was being changed at the same time', async () => {
  await show();
  mocked.startPayment.mockRejectedValue(new WalkInError(409, { code: 'CONCURRENT_MODIFICATION', message: 'x' }));
  await press('GCash', 'radio');
  await press(PAY);
  await press(PAY);
  expect(mocked.startPayment.mock.calls[1][2]).toBe(mocked.startPayment.mock.calls[0][2]);
});

it('sends one request on a double press, and a late answer opens nothing', async () => {
  await show();
  let answer: (p: api.Payment) => void = () => undefined;
  mocked.startPayment.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await press('GCash', 'radio');
  const button = screen.getByRole('button', { name: PAY });
  await act(async () => {
    fireEvent.press(button);
    fireEvent.press(button);
  });
  expect(mocked.startPayment).toHaveBeenCalledTimes(1);
  // Signed out while it was on the way.
  await cleanup();
  client.clear();
  await act(async () => answer(payment()));
  await settle();
  expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
  expect(mocked.startPayment).toHaveBeenCalledTimes(1);
});

it('reads again after a start, so a replayed old answer does not stand', async () => {
  await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment({ status: 'FAILED', next_action: null }));
    return payment();
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText('The payment did not go through. Your visit is not confirmed.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
});

it('says the provider page could not be opened', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValue(new Error('no browser'));
  await show();
  await press('Open payment page');
  expect(screen.getByText('We could not open the payment page. Try again.')).toBeTruthy();
});

it('says before the start that the method cannot be changed', async () => {
  await show();
  expect(screen.getByText('To change the method after you start, cancel that payment first.')).toBeTruthy();
});

it.each([
  ['ahead', 3_600_000],
  ['behind', -3_600_000],
])("words the time left by the server's clock when the phone is %s", async (_, phoneAhead) => {
  // The hold really has ten minutes left.
  const serverNow = Date.now() - phoneAhead;
  const until = new Date(serverNow + 600_000).toISOString();
  await show(visit({ hold_expires_at: until, skew: -phoneAhead }));
  expect(screen.getByText(/Time left to pay: about (10:00|9:5\d)/)).toBeTruthy();
  expect(screen.queryByText(/The time to pay ended|The reserved time has ended/)).toBeNull();
});

const CANCEL = 'Cancel payment to use another method';
const YES = 'Yes, cancel the payment';

it('6P-1: cancels only on the second press, then needs a new choice and a new press before anything is started', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  await press(CANCEL);
  expect(screen.getByText(/Do not cancel if you already approved it/)).toBeTruthy();
  expect(mocked.cancelPayment).not.toHaveBeenCalled();
  await press('Keep the payment');
  await press(CANCEL);
  mocked.cancelPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment({ status: 'CANCELLED', next_action: null, can_start_payment: true }));
    return payment({ status: 'CANCELLED', next_action: null, can_start_payment: true });
  });
  await press(YES);
  expect(mocked.cancelPayment).toHaveBeenCalledWith('p1', expect.any(String));
  expect(screen.getByText('The payment was cancelled. Your visit is not confirmed.')).toBeTruthy();
  await press(PAY);
  expect(screen.getByText('Choose how to pay.')).toBeTruthy();
  expect(mocked.startPayment).not.toHaveBeenCalled();
});

it.each([
  ['payment_already_paid', 'This payment was already made, so it cannot be cancelled.'],
  ['payment_not_cancellable', 'The payment could not be cancelled yet. Check its status and try again.'],
])('6P-1: a refused cancel (%s) says why and offers no new payment', async (reason, text) => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: reason, message: 'x' }));
  await press(CANCEL);
  await press(YES);
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});

it('6P-1: an unanswered cancel claims nothing', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockRejectedValue(new TypeError('offline'));
  await press(CANCEL);
  await press(YES);
  expect(screen.getByText(/We do not know whether the payment was cancelled/)).toBeTruthy();
  expect(screen.getByText('Your GCash payment of ₱650.00 is not confirmed yet.')).toBeTruthy();
});

it('6P-1: a payment under review is said so, and no payment button is offered', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ status: 'FAILED', under_review: true, next_action: null }));
  await show(visit({ allowed_actions: ['cancel'] }));
  expect(screen.getByText(/does not match the amount\. Our finance team is checking it\. Do not pay again\./)).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'GCash' })).toBeNull();
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
  expect(screen.queryByText('Book a new time')).toBeNull();
  expect(screen.getByRole('button', { name: 'Check payment status' })).toBeTruthy();
});

const cancelled = () => payment({ status: 'CANCELLED', next_action: null, can_start_payment: true });
const lostCancel = async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockRejectedValue(new TypeError('offline'));
  await press(CANCEL);
  await press(YES);
};

it('6M-8 n-1: a read that shows the lost cancel as done takes the doubt away', async () => {
  await lostCancel();
  mocked.fetchPayment.mockResolvedValue(cancelled());
  await press('Check payment status');
  expect(screen.getByText(/The payment was cancelled/)).toBeTruthy();
  expect(screen.queryByText(/We do not know whether/)).toBeNull();
});

it('6M-8 n-1: a read that shows the lost start as paid drops "Try again"', async () => {
  await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment({ status: 'PAID', appointment_status: 'CONFIRMED', next_action: null }));
    throw new TypeError('network');
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText(/Your visit is confirmed/)).toBeTruthy();
  expect(screen.queryByText(PAY_UNKNOWN)).toBeNull();
});

it('6M-8 n-2: "Keep the payment" returns focus to the cancel button', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  await press(CANCEL);
  focus.mockClear();
  await press('Keep the payment');
  expect(focus).toHaveBeenCalledTimes(1);
  focus.mockRestore();
});

it('6M-8 n-5: under review after the time ran out, it says whom to ask and nothing about booking', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ status: 'FAILED', appointment_status: 'EXPIRED', under_review: true, next_action: null }));
  await show(visit({ status: 'EXPIRED', allowed_actions: [], hold_expires_at: '2020-01-01T00:00:00Z' }));
  expect(screen.getByText('Contact the clinic about it.')).toBeTruthy();
  expect(screen.queryByText(/book another/i)).toBeNull();
  // 6M-8 m-4: the time has passed, and still no booking button while the money is being checked.
  expect(screen.queryByRole('button', { name: 'Book a new time' })).toBeNull();
});

it('6M-8 m-4: a double press cancels once', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockImplementation(() => new Promise(() => undefined));
  await press(CANCEL);
  const yes = screen.getByRole('button', { name: YES });
  await act(async () => {
    fireEvent.press(yes);
    fireEvent.press(yes);
  });
  expect(mocked.cancelPayment).toHaveBeenCalledTimes(1);
});

it('6M-8 m-4: a repeated cancel keeps its key', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  // No read gets through either: a server state would end the earlier request and its key.
  mocked.fetchPayment.mockRejectedValue(new TypeError('offline'));
  mocked.cancelPayment.mockRejectedValue(new TypeError('offline'));
  await press(CANCEL);
  await press(YES);
  await press(CANCEL);
  await press(YES);
  const [first, second] = mocked.cancelPayment.mock.calls;
  expect(second[1]).toBe(first[1]);
});

it('6M-8 m-4: the method chosen before a cancel is cleared by it', async () => {
  await show();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    return payment();
  });
  await press('GCash', 'radio');
  await press(PAY);
  mocked.cancelPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(cancelled());
    return cancelled();
  });
  await press(CANCEL);
  await press(YES);
  await press(PAY);
  expect(screen.getByText('Choose how to pay.')).toBeTruthy();
  expect(mocked.startPayment).toHaveBeenCalledTimes(1);
});

it('6M-8 m-4: an older read cannot overwrite the cancel answer', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  let late: (p: api.Payment) => void = () => undefined;
  mocked.fetchPayment.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
  await press('Check payment status');
  mocked.cancelPayment.mockResolvedValue(cancelled());
  await press(CANCEL);
  await press(YES);
  await act(async () => late(payment()));
  await settle();
  expect(screen.getByText(/The payment was cancelled/)).toBeTruthy();
});

it('6M-8 m-4: after a refused cancel, the payment and the visit are read again', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockRejectedValue(new WalkInError(503, { code: 'DEPENDENCY_UNAVAILABLE', message: 'x' }));
  const reads = mocked.fetchPayment.mock.calls.length;
  reload.mockClear();
  await press(CANCEL);
  await press(YES);
  expect(screen.getByText('The payment could not be cancelled yet. Check its status and try again.')).toBeTruthy();
  expect(mocked.fetchPayment.mock.calls.length).toBeGreaterThan(reads);
  expect(reload).toHaveBeenCalled();
});

it('6M-8 m-4: cancel is disabled offline and hidden beside another open action', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show(visit(), { offline: true });
  expect(screen.getByRole('button', { name: CANCEL }).props.accessibilityState.disabled).toBe(true);
  await cleanup();
  client.clear();
  await show(visit(), { blocked: true });
  expect(screen.queryByRole('button', { name: CANCEL })).toBeNull();
});

it('review-6m10 m-4: a dead payment does not settle a lost start', async () => {
  await show();
  mocked.startPayment.mockImplementation(async () => {
    // The read after it still shows an earlier, failed attempt.
    mocked.fetchPayment.mockResolvedValue(payment({ status: 'FAILED', next_action: null }));
    throw new TypeError('network');
  });
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText(PAY_UNKNOWN)).toBeTruthy();
});

const returned = { status: 'REFUNDED', next_action: null, refund: { status: 'SUCCEEDED', reason_code: 'PAYMENT_CANCELLED_BY_PAYER', amount: { amount: 65000, currency: 'PHP' } } };

it('6P-4: offers a new payment after the cancelled money was returned, when the server says one can start', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ ...returned, can_start_payment: true }));
  await show();
  expect(screen.getByText(/It was returned in full/)).toBeTruthy();
  expect(screen.getByRole('button', { name: PAY })).toBeTruthy();
});

it.each([['REFUNDED', returned], ['FAILED', { status: 'FAILED', next_action: null }]])('6P-4: offers none after a %s payment when the server does not', async (_, over) => {
  mocked.fetchPayment.mockResolvedValue(payment(over));
  await show();
  expect(screen.queryByRole('button', { name: PAY })).toBeNull();
});

const asked = () => payment({ cancel_requested: true, next_action: null });

it('6P-5: says "You asked to cancel" from the server flag on a fresh load, and gets the link again', async () => {
  mocked.fetchPayment.mockResolvedValue(asked());
  await show();
  expect(screen.getByText(/You asked to cancel this payment/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    return payment();
  });
  await press('Continue with this payment');
  expect(screen.getByRole('button', { name: 'Open payment page' })).toBeTruthy();
});

it('6P-5: shows the page button and no such claim when the server records no cancel', async () => {
  await lostCancel();
  expect(screen.getByRole('button', { name: 'Open payment page' })).toBeTruthy();
  expect(screen.queryByText(/You asked to cancel this payment/)).toBeNull();
});

it('6P-5: keeps no old link when neither the cancel nor the next read is answered', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.fetchPayment.mockRejectedValue(new TypeError('offline'));
  mocked.cancelPayment.mockRejectedValue(new TypeError('offline'));
  await press(CANCEL);
  await press(YES);
  expect(screen.getByRole('button', { name: 'Get the payment link again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
  expect(screen.queryByText(/You asked to cancel this payment/)).toBeNull();
});

it('6P-4: holds back the link after an unanswered cancel until the patient goes on with the payment', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  mocked.cancelPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(asked());
    throw new TypeError('offline');
  });
  await press(CANCEL);
  await press(YES);
  expect(screen.getByText(/money paid for it may be returned/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open payment page' })).toBeNull();
  mocked.startPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(payment());
    return payment();
  });
  await press('Continue with this payment');
  expect(mocked.startPayment).toHaveBeenCalledWith('ap1', 'GCASH', expect.any(String));
  expect(screen.getByRole('button', { name: 'Open payment page' })).toBeTruthy();
});

it('6P-4: says late money is returned after a cancel the server accepted, whatever it closed as', async () => {
  mocked.fetchPayment.mockResolvedValue(payment());
  await show();
  const closed = payment({ status: 'EXPIRED', next_action: null, can_start_payment: true });
  mocked.cancelPayment.mockImplementation(async () => {
    mocked.fetchPayment.mockResolvedValue(closed);
    return closed;
  });
  await press(CANCEL);
  await press(YES);
  expect(screen.getByText(/still arrives, it is returned in full/)).toBeTruthy();
});

const refunded = (status: NonNullable<api.Payment['refund']>['status']) =>
  payment({ status: 'PAID', appointment_status: 'CANCELLED', next_action: null, refund: { status, reason_code: 'BOOKING_NOT_APPROVED', amount: { amount: 65000, currency: 'PHP' } } });
const offVisit = () => visit({ status: 'CANCELLED', allowed_actions: [], hold_expires_at: null });

it('reads the visit again when the refund is not what it was read after, once (check-fees27 M-1)', async () => {
  mocked.fetchPayment.mockResolvedValue(refunded('SUCCEEDED'));
  await show(offVisit());
  await reads(2);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('keeps checking while a refund is approved or processing, then reads the visit and stops', async () => {
  jest.useFakeTimers();
  mocked.fetchPayment.mockResolvedValueOnce(refunded('APPROVED')).mockResolvedValueOnce(refunded('PROCESSING')).mockResolvedValue(refunded('SUCCEEDED'));
  await render(<QueryClientProvider client={client}><PaymentPanel visit={offVisit()} offline={false} reload={reload} blocked={false} /></QueryClientProvider>);
  const after = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  await after(100);
  await after(POLL_MS);
  await after(POLL_MS);
  expect(mocked.fetchPayment).toHaveBeenCalledTimes(3);
  expect(reload).toHaveBeenCalledTimes(3);
  await after(POLL_MS * 5);
  expect(mocked.fetchPayment).toHaveBeenCalledTimes(3);
  jest.useRealTimers();
});

it('"Check payment status" also reads the visit again', async () => {
  mocked.fetchPayment.mockResolvedValue(refunded('SUCCEEDED'));
  await show(offVisit());
  reload.mockClear();
  await press('Check payment status');
  expect(reload).toHaveBeenCalledTimes(1);
});

it('shows no amount to pay and no time to pay where the server offers no payment (check-fees27 M-2)', async () => {
  await show(visit({ allowed_actions: [] }));
  expect(screen.getByText(PAY_UNAVAILABLE)).toBeTruthy();
  expect(screen.queryByText(/^Amount:/)).toBeNull();
  expect(screen.queryByText(/Time left to pay/)).toBeNull();
});

it('shows neither beside an open payment the server no longer offers', async () => {
  mocked.fetchPayment.mockResolvedValue(payment({ next_action: null }));
  await show(visit({ allowed_actions: [] }));
  expect(screen.queryByText(/^Amount:/)).toBeNull();
  expect(screen.queryByText(/Time left to pay/)).toBeNull();
});

it('shows neither once the server refused as too late, whatever the visit still says', async () => {
  mocked.startPayment.mockRejectedValue(new WalkInError(409, { code: 'INVALID_STATE_TRANSITION', reason_code: 'approval_time_passed' }));
  await show();
  await press('GCash', 'radio');
  await press(PAY);
  expect(screen.getByText(/It is too late for the clinic to answer/)).toBeTruthy();
  expect(screen.queryByText(/^Amount:/)).toBeNull();
  expect(screen.queryByText(/Time left to pay/)).toBeNull();
});
