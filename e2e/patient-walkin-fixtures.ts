import type { Page, Route, WebSocketRoute } from '@playwright/test';
import { mockApi } from './helpers';

/*
 * Increment 5.10: the patient's walk-in join and live position (test data only). Every name, id and address is
 * synthetic. The fixture is a small state machine: a join creates an entry that the GETs return, and `failNext`
 * queues a refusal for the next matching request.
 */

export const DOCTOR_PAGE = '/directory/doctor/01a1ed01-0000-7000-8000-00000000d001';
export const SERVICE_ID = 'ps1';
export const JOIN_PAGE = `/directory/walkin/${SERVICE_ID}`;
export const USER_ID = '01a1ec01-0000-7000-8000-000000000001';
const SELF_PROFILE_ID = '01a1ec01-0000-7000-8000-0000000000p1';

const ok = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data, meta: {}, message: null }) });

export interface ApiFailure {
  status: number;
  code: string;
  reason_code?: string;
  message?: string;
  errors?: Record<string, string[]>;
}

export interface PreviewState {
  state: 'NOT_STARTED' | 'OPEN' | 'PAUSED' | 'CLOSED';
  state_reason_code: string | null;
  accepts_remote_registration: boolean;
  remote_refusal_reason_code: string | null;
  fee: { amount: number; currency: string };
  estimate: { min_minutes: number | null; max_minutes: number | null; is_estimate: boolean; may_not_be_served_today: boolean | null; wait_status: string } | null;
  requires_late_risk_acknowledgement: boolean;
}

export interface EntryState {
  id: string;
  label: string;
  queue_number: number;
  status: string;
  estimate: { position: number; min_minutes: number | null; max_minutes: number | null; is_estimate: boolean; may_not_be_served_today: boolean | null; wait_status: string } | null;
  payer_type: 'SELF_PAY' | 'HMO';
  coverage?: { status: string; hmo_name: string | null } | null;
}

export interface PatientFixture {
  preview: PreviewState;
  /** The patient's own entries. */
  entries: EntryState[];
  failNext: Record<string, ApiFailure[]>;
  /** Fail every matching request with this refusal. */
  failAlways: Record<string, ApiFailure>;
  calls: string[];
  bodies: Record<string, unknown[]>;
  /** Idempotency-Key headers seen per route name. */
  keys: Record<string, string[]>;
  /** Hold this route's answers until released (for a loading state). */
  hold: Record<string, boolean>;
}

export function openPreview(overrides: Partial<PreviewState> = {}): PreviewState {
  return {
    state: 'OPEN', state_reason_code: null, accepts_remote_registration: true, remote_refusal_reason_code: null, fee: { amount: 65000, currency: 'PHP' },
    estimate: { min_minutes: 10, max_minutes: 25, is_estimate: true, may_not_be_served_today: false, wait_status: 'ESTIMATED' },
    requires_late_risk_acknowledgement: false, ...overrides,
  };
}

export function entryState(overrides: Partial<EntryState> = {}): EntryState {
  return {
    id: 'en1', label: 'A-07', queue_number: 7, status: 'WAITING', payer_type: 'SELF_PAY',
    estimate: { position: 3, min_minutes: 10, max_minutes: 25, is_estimate: true, may_not_be_served_today: false, wait_status: 'ESTIMATED' }, ...overrides,
  };
}

const full = (e: EntryState) => ({
  id: e.id, label: e.label, queue_number: e.queue_number, status: e.status, queue_id: 'q1', local_date: '2026-11-28', timezone: 'Asia/Manila',
  clinic_location_id: 'loc1', location_name: 'Makati branch', doctor_profile_id: 'doc-synthetic', doctor_name: 'Dr. Ana Reyes', doctor_service_id: SERVICE_ID,
  service_name: 'Consultation', fee: { amount: 65000, currency: 'PHP' }, payer_type: e.payer_type, registered_at: '2026-11-28T01:00:00Z', arrived_at: null,
  coverage: e.coverage ?? null,
  estimate: ['REGISTERED', 'WAITING', 'CALLED'].includes(e.status) ? e.estimate : null,
});

function errorBody(e: ApiFailure) {
  return JSON.stringify({ success: false, message: e.message ?? 'Refused.', errors: e.errors ?? {}, code: e.code, reason_code: e.reason_code ?? null });
}

export function defaultPatientFixture(overrides: Partial<PatientFixture> = {}): PatientFixture {
  return { preview: openPreview(), entries: [], failNext: {}, failAlways: {}, calls: [], bodies: {}, keys: {}, hold: {}, ...overrides };
}

/** Mocks the patient's walk-in API on top of the shared mocks (signed in, PATIENT). Returns the fixture. */
export async function mockPatientWalkIn(page: Page, overrides: Partial<PatientFixture> = {}): Promise<PatientFixture> {
  await mockApi(page, { signedIn: true });
  const fx = defaultPatientFixture(overrides);
  await page.route('**/api/v1/broadcasting/auth', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ auth: 'mediconnect-e2e-key:0000', channel_data: JSON.stringify({ user_id: '1', user_info: {} }) }) }),
  );

  await page.route(/\/api\/v1\/walk-ins(\/|\?|$)/, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = req.method();
    let name: string | null = null;
    let run: () => { data: unknown; status?: number } | { error: ApiFailure } = () => ({ error: { status: 404, code: 'NOT_FOUND' } });
    let match: RegExpMatchArray | null;
    const body = method === 'POST' ? ((req.postDataJSON() ?? {}) as Record<string, unknown>) : {};

    if (method === 'GET' && path === '/walk-ins/join-preview') {
      name = 'GET /walk-ins/join-preview';
      run = () => ({
        data: {
          doctor_service_id: SERVICE_ID, service_name: 'Consultation', doctor_name: 'Dr. Ana Reyes', clinic_location_id: 'loc1', location_name: 'Makati branch', timezone: 'Asia/Manila',
          local_date: '2026-11-28', ...fx.preview, estimate: fx.preview.accepts_remote_registration ? fx.preview.estimate : null,
        },
      });
    } else if (method === 'POST' && path === '/walk-ins') {
      name = 'POST /walk-ins';
      run = () => {
        const created = entryState({ id: `en${fx.entries.length + 1}`, label: 'A-07', status: 'WAITING', payer_type: body.payer_type === 'HMO' ? 'HMO' : 'SELF_PAY', coverage: body.hmo_membership_id ? { status: 'PENDING', hmo_name: 'Sample Health HMO' } : null, estimate: fx.preview.estimate ? { position: 3, ...fx.preview.estimate } : null });
        fx.entries.push(created);
        return { data: full(created), status: 201 };
      };
    } else if (method === 'GET' && path === '/walk-ins/queue') {
      name = 'GET /walk-ins/queue';
      run = () => ({ data: fx.entries.map(full) });
    } else if (method === 'GET' && (match = path.match(/^\/walk-ins\/([^/]+)$/))) {
      name = 'GET /walk-ins/:id';
      const id = match[1];
      run = () => {
        const found = fx.entries.find((e) => e.id === id);
        return found ? { data: full(found) } : { error: { status: 404, code: 'NOT_FOUND' } };
      };
    } else if (method === 'POST' && (match = path.match(/^\/walk-ins\/([^/]+)\/cancel$/))) {
      name = 'POST /walk-ins/:id/cancel';
      const id = match[1];
      run = () => {
        const found = fx.entries.find((e) => e.id === id);
        if (!found) return { error: { status: 404, code: 'NOT_FOUND' } };
        found.status = 'CANCELLED';
        return { data: full(found) };
      };
    }
    if (!name) return route.fulfill({ status: 404, contentType: 'application/json', body: errorBody({ status: 404, code: 'NOT_FOUND' }) });

    fx.calls.push(name);
    if (method === 'POST') {
      (fx.bodies[name] ??= []).push(body);
      (fx.keys[name] ??= []).push(req.headers()['idempotency-key'] ?? '');
    }
    while (fx.hold[name]) await new Promise((r) => setTimeout(r, 50));
    const failure = fx.failNext[name]?.shift() ?? fx.failAlways[name];
    if (failure) return route.fulfill({ status: failure.status, contentType: 'application/json', body: errorBody(failure) });
    const result = run();
    if ('error' in result) return route.fulfill({ status: result.error.status, contentType: 'application/json', body: errorBody(result.error) });
    return route.fulfill(ok(result.data, result.status ?? 200));
  });
  return fx;
}

export function failNext(fx: PatientFixture, route: string, failure: ApiFailure): void {
  (fx.failNext[route] ??= []).push(failure);
}

export function count(fx: PatientFixture, route: string): number {
  return fx.calls.filter((c) => c === route).length;
}

/**
 * Accepts the Pusher connection and confirms every subscription (the Pusher protocol, faked). The Expo web bundle
 * reads the Reverb key at server start, so realtime specs need the four EXPO_PUBLIC_REVERB_* variables.
 */
export async function fakeReverb(page: Page, key: string): Promise<{ sockets: WebSocketRoute[]; setRefuse: (refuse: boolean) => void }> {
  const sockets: WebSocketRoute[] = [];
  let refuse = false;
  await page.routeWebSocket(new RegExp(`/app/${key}`), (ws) => {
    if (refuse) {
      ws.close({ code: 1011, reason: 'test: refused' });
      return;
    }
    sockets.push(ws);
    ws.send(JSON.stringify({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: `1.${sockets.length}`, activity_timeout: 120 }) }));
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { event: string; data?: { channel?: string } };
      if (msg.event === 'pusher:subscribe' && msg.data?.channel) {
        ws.send(JSON.stringify({ event: 'pusher_internal:subscription_succeeded', channel: msg.data.channel, data: JSON.stringify({ presence: { count: 1, ids: ['1'], hash: { '1': {} } } }) }));
      }
    });
  });
  return { sockets, setRefuse: (next) => (refuse = next) };
}

/** A WalkInEntryUpdated hint on the patient's own user channel. */
export function entryHint(entryId: string, status: string, queueVersion: number): string {
  return JSON.stringify({
    event: 'WalkInEntryUpdated',
    channel: `presence-user.${USER_ID}`,
    data: JSON.stringify({ entry_id: entryId, status, queue_version: queueVersion, occurred_at: '2026-11-28T02:00:00Z' }),
  });
}

export { SELF_PROFILE_ID };
