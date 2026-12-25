/**
 * Phones run Hermes, which has no `crypto`. Every write below must still send its Idempotency-Key
 * (review-6m5b M-1). Synthetic data only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import AddFamilyMember from '@/app/(app)/family/new';
import { CancelPanel } from '@/features/appointments/CancelPanel';
import type { AppointmentDetail } from '@/features/appointments/api';
import { useBooking } from '@/features/booking/useBooking';
import { PaymentPanel } from '@/features/payments/PaymentPanel';
import { IntentKeys } from '@/features/walkins/idempotency';
import { submitJoin } from '@/features/walkins/joinFlow';
import { joinQueue } from '@/features/walkins/patientApi';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router, useNavigation: () => ({ setOptions: jest.fn() }), Stack: { Screen: () => null } };
});
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-network', () => ({ useNetworkState: () => ({ isConnected: true }) }));

const webCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
const realFetch = globalThis.fetch;
const sent: { path: string; key: string | null }[] = [];
let client: QueryClient;
let nativeKeys = 0;

beforeAll(() => {
  // What a phone has: the native generator of expo-modules-core, and no Web Crypto.
  const expoGlobal = (globalThis as unknown as { expo: { uuidv4: () => string } }).expo;
  expoGlobal.uuidv4 = () => `00000000-0000-4000-8000-${String(++nativeKeys).padStart(12, '0')}`;
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
});
afterAll(() => Object.defineProperty(globalThis, 'crypto', webCrypto));

beforeEach(() => {
  sent.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  globalThis.fetch = jest.fn(async (input: Request) => {
    const path = new URL(input.url).pathname.replace('/api/v1', '');
    if (input.method !== 'GET') sent.push({ path, key: input.headers.get('Idempotency-Key') });
    const data = path === '/availability/holds' ? { reservation_id: 'r1', expires_at: new Date(Date.now() + 600_000).toISOString() } : { id: 'x1' };
    const status = input.method === 'GET' ? 404 : 201;
    return new Response(JSON.stringify({ success: status < 400, data, code: status < 400 ? undefined : 'NOT_FOUND' }), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(async () => {
  await cleanup();
  client.clear();
  globalThis.fetch = realFetch;
});

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const settle = () => act(() => new Promise((done) => setTimeout(done, 10)));
const press = async (name: string, role: 'button' | 'radio' | 'checkbox' = 'button') => {
  await act(async () => void fireEvent.press(screen.getByRole(role, { name })));
  await settle();
};
const sentWithKey = (path: string) => expect(sent).toContainEqual({ path, key: expect.stringMatching(/^00000000-0000-4000-8000-/) });

const visit = (over: object) =>
  ({ id: 'ap1', status: 'PENDING_PAYMENT', payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: new Date(Date.now() + 600_000).toISOString(), doctor: { id: 'd1' }, ...over }) as unknown as AppointmentDetail;

it('books: holds the time, then books it', async () => {
  const { result } = await renderHook(() => useBooking(jest.fn()), { wrapper });
  await act(() => result.current.holdTime('s1', 'p1'));
  await act(() => result.current.book({ reservation_id: 'r1', payer_type: 'SELF_PAY' } as never, 'Book'));
  sentWithKey('/availability/holds');
  sentWithKey('/appointments');
});

it('pays', async () => {
  await render(<PaymentPanel visit={visit({ allowed_actions: ['pay'] })} offline={false} reload={jest.fn(async () => undefined)} blocked={false} />, { wrapper });
  await settle();
  await press('GCash', 'radio');
  await press('Continue to pay ₱650.00');
  sentWithKey('/payments');
});

it('cancels', async () => {
  const v = visit({ status: 'CONFIRMED', allowed_actions: ['cancel'], cancellation_preview: { refund_eligibility: null } });
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const Opening = () => {
    const [open, setOpen] = useState(false);
    return <CancelPanel visit={v} offline={false} reload={async () => v} open={open} blocked={false} onOpen={setOpen} note={null} onNote={jest.fn()} />;
  };
  await render(<Opening />, { wrapper });
  await press('Cancel visit');
  await act(async () => void fireEvent.press(screen.getAllByRole('radio')[0]!));
  await press('Yes, cancel it');
  sentWithKey('/appointments/ap1/cancel');
});

it('joins a queue', async () => {
  const result = await submitJoin(new IntentKeys(), { doctorServiceId: 's1', patientProfileId: 'p1', payerType: 'SELF_PAY', hmoCardName: '', acknowledgeLateRisk: false }, joinQueue);
  expect(result.ok).toBe(true);
  sentWithKey('/walk-ins');
});

it('adds a family member', async () => {
  await render(<AddFamilyMember />, { wrapper });
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('First name'), 'Test');
    fireEvent.changeText(screen.getByLabelText('Last name'), 'Child');
    fireEvent.changeText(screen.getByLabelText('Date of birth'), '2018-05-17');
  });
  await press('Child', 'radio');
  await press("I am this person's parent, legal guardian, or otherwise authorised to manage their health information and to share it with their doctors.", 'checkbox');
  await press('Add family member');
  expect(sent.map((s) => s.key)).toEqual([expect.stringMatching(/^00000000-0000-4000-8000-/)]);
});
