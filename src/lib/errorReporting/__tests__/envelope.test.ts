/**
 * The real SDK, set up as the app sets it up, with a transport that keeps the bytes instead of sending them.
 * `UNSCRUBBED=1 pnpm jest errorReporting` runs the same cases on the SDK's own defaults: every "ZZTYPED" case must fail.
 */
import { captureSession, createTransport, getCurrentScope, getGlobalScope, getIsolationScope, startSession } from '@sentry/core';
import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { appRelease } from '../scrub';
import { start } from '../sdk';

// Jest has no native config: the app's own, as a build embeds it.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: jest.requireActual('../../../../app.config').default } }));

const DSN = 'https://public@sentry.invalid/1';
const MARK = 'ZZTYPED';
const sent: string[] = [];

type Handler = (error: unknown, isFatal?: boolean) => void;
const errorUtils = (globalThis as unknown as { ErrorUtils: { setGlobalHandler: (handler: Handler) => void; getGlobalHandler: () => Handler } }).ErrorUtils;

beforeAll(() => {
  errorUtils.setGlobalHandler(() => undefined);
  const test: Sentry.ReactNativeOptions = {
    // The app samples no traces; this makes the SDK build one, to show it is still not sent.
    tracesSampleRate: 1,
    transport: (transportOptions) =>
      createTransport(transportOptions, async ({ body }) => {
        sent.push(typeof body === 'string' ? body : new TextDecoder().decode(body));
        return { statusCode: 200 };
      }),
  };
  if (process.env.UNSCRUBBED) Sentry.init({ dsn: DSN, release: 'unscrubbed', enableNative: false, enableNativeNagger: false, ...test });
  else start(DSN, test);
});

beforeEach(() => {
  for (const scope of [getCurrentScope(), getIsolationScope(), getGlobalScope()]) scope.clear();
  sent.length = 0;
});

async function envelopes(): Promise<string> {
  // The native-handler path builds its event after a tick.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await Sentry.flush();
  return sent.join('\n');
}

/** The one event that was sent, parsed. */
async function event(): Promise<Record<string, any>> {
  await envelopes();
  expect(sent).toHaveLength(1);
  const [, header, payload] = sent[0].split('\n');
  expect(JSON.parse(header).type).toBe('event');
  return JSON.parse(payload);
}

/** An error as a shipped build would throw it: frames in the bundle, here loaded from an address that names things. */
function bundleError(message: string, Kind: ErrorConstructor = TypeError): Error {
  const error = new Kind(message);
  // As an engine writes it: the message first, then where it was thrown.
  error.stack = `${error.name}: ${message}\n    at renderVisit (https://app.example/appointments/${MARK}/index.android.bundle?q=${MARK}:10:5)\n    at run (https://app.example/_expo/entry-0123456789abcdef0123456789abcdef.js:2:7)`;
  return error;
}

async function expectScrubbed(): Promise<Record<string, any>> {
  const payload = await event();
  expect(sent.join('\n')).not.toContain(MARK);
  expect(payload.exception.values.length).toBeGreaterThan(0);
  return payload;
}

it('keeps what is needed to find the fault: kind, script, function and line', async () => {
  Sentry.captureException(bundleError(`cannot read ${MARK}`));
  const payload = await expectScrubbed();
  const [value] = payload.exception.values;
  expect(value.type).toBe('TypeError');
  expect(value.value).toBeUndefined();
  expect(value.stacktrace.frames).toContainEqual(expect.objectContaining({ filename: 'app:///index.android.bundle', function: 'renderVisit', lineno: 10, colno: 5 }));
  expect(payload.sdk.settings.infer_ip).toBe('never');
});

it('sends no error message, custom name, property or cause', async () => {
  const error = bundleError(`Juan ${MARK} 09170000000\n    at ${MARK} (https://app.example/x.js:1:1)`);
  error.name = `Error for ${MARK}`;
  Object.assign(error, { body: { note: MARK }, token: MARK, cause: new Error(`cause ${MARK}`) });
  Sentry.captureException(error);
  await expectScrubbed();
});

it('reads no frame, function or file name out of the lines of a message', async () => {
  const hash = 'entry-0123456789abcdef0123456789abcdef.js';
  const message = [
    'not found',
    `    at ${MARK} (https://app.example/${hash}:3:4)`,
    `    at ${MARK}b (main.jsbundle:5:6)`,
    `    at call (https://app.example/${MARK}.js:7:8)`,
    `${MARK}@https://app.example/${MARK}c.js:9:10`,
  ].join('\n');
  const error = new TypeError(message);
  // As an engine writes it: the message first, then where it was thrown.
  error.stack = `TypeError: ${message}\n    at renderVisit (https://app.example/index.android.bundle:10:5)`;
  Sentry.captureException(error);
  const payload = await expectScrubbed();
  expect(payload.exception.values[0].stacktrace.frames).toEqual([expect.objectContaining({ function: 'renderVisit', lineno: 10 })]);
});

it('sends nothing the app or a library put on the scope: user, tags, extras, device, fingerprint', async () => {
  Sentry.setUser({ id: MARK, email: `${MARK}@example.test`, username: MARK, ip_address: '203.0.113.9' });
  Sentry.setTag('patient', MARK);
  Sentry.setExtra('search', MARK);
  Sentry.setContext('device', { name: `${MARK}'s iPhone` });
  Sentry.withScope((scope) => {
    scope.setFingerprint([MARK]);
    scope.setTransactionName(`/family/${MARK}`);
    Sentry.captureException(bundleError('scope'));
  });
  const payload = await expectScrubbed();
  expect(Object.keys(payload).sort()).toEqual(['environment', 'event_id', 'exception', 'level', 'platform', 'release', 'sdk', 'tags', 'timestamp']);
  expect(payload.tags).toEqual({ os: 'ios' });
  expect(sent.join('\n')).not.toContain('203.0.113.9');
});

it('holds and sends no breadcrumbs: console, touch, typing, routes, network', async () => {
  Sentry.addBreadcrumb({ category: 'console', message: `log ${MARK}` });
  Sentry.addBreadcrumb({ category: 'ui.click', message: `View[label="${MARK}"]` });
  Sentry.addBreadcrumb({ category: 'ui.input', message: MARK });
  Sentry.addBreadcrumb({ category: 'navigation', data: { from: `/search?q=${MARK}`, to: `/family/${MARK}`, params: { id: MARK } } });
  Sentry.addBreadcrumb({ category: 'fetch', type: 'http', data: { url: `https://api.example/x?q=${MARK}`, request_body: MARK, response_body: MARK, headers: { Authorization: MARK } } });
  // Nothing is held, so an account that signs in next finds nothing of this one.
  expect(getIsolationScope().getScopeData().breadcrumbs).toEqual([]);
  Sentry.captureException(bundleError('crumbs'));
  await expectScrubbed();
});

it('sends no request: address, query, headers, cookies or body', async () => {
  Sentry.withScope((scope) => {
    scope.addEventProcessor((e) => ({
      ...e,
      request: { url: `https://app.example/family/${MARK}`, query_string: `q=${MARK}`, headers: { Authorization: `Bearer ${MARK}`, Referer: MARK }, cookies: { session: MARK }, data: { name: MARK } },
      contexts: { response: { body: MARK }, app: { view_names: [`/visit/${MARK}`] } },
    }));
    Sentry.captureException(bundleError('request'));
  });
  await expectScrubbed();
});

it('sends no stack-frame variables or source lines', async () => {
  Sentry.withScope((scope) => {
    scope.addEventProcessor((e) => {
      for (const frame of e.exception?.values?.[0].stacktrace?.frames ?? []) {
        Object.assign(frame, { vars: { memberName: MARK }, context_line: MARK, pre_context: [MARK], post_context: [MARK], module: MARK, abs_path: `https://app.example/${MARK}` });
      }
      return e;
    });
    Sentry.captureException(bundleError('frames'));
  });
  await expectScrubbed();
});

it('keeps a debug id (to match a source map) with the script name only', async () => {
  Sentry.withScope((scope) => {
    scope.addEventProcessor((e) => ({
      ...e,
      debug_meta: { images: [{ type: 'sourcemap', debug_id: 'abc', code_file: `https://app.example/family/${MARK}/entry-0123456789abcdef0123456789abcdef.js?q=${MARK}` }, { type: 'wasm', debug_id: MARK, code_file: MARK }] },
    }));
    Sentry.captureException(bundleError('debug id'));
  });
  const payload = await expectScrubbed();
  expect(payload.debug_meta.images).toEqual([{ type: 'sourcemap', debug_id: 'abc', code_file: 'app:///entry-0123456789abcdef0123456789abcdef.js' }]);
});

it('sends no attachment: no screenshot or view hierarchy', async () => {
  Sentry.withScope((scope) => {
    scope.addAttachment({ filename: 'screenshot.png', data: `${MARK} pixels` });
    scope.addAttachment({ filename: 'view-hierarchy.json', data: JSON.stringify({ text: MARK }) });
    Sentry.captureException(bundleError('attachment'));
  });
  await expectScrubbed();
});

it('sends no performance trace', async () => {
  Sentry.startSpan({ name: `/appointments/${MARK}`, op: 'navigation', forceTransaction: true }, () => {
    Sentry.startSpan({ name: `GET https://api.example/search?q=${MARK}`, op: 'http.client', attributes: { 'http.query': `q=${MARK}` } }, () => undefined);
  });
  expect(await envelopes()).toBe('');
});

it('sends no captured message', async () => {
  Sentry.captureMessage(`typed ${MARK}`);
  expect(await envelopes()).not.toContain(MARK);
});

it('sends no thrown text or object', async () => {
  Sentry.captureException(`thrown ${MARK}`);
  Sentry.captureException({ patient: MARK, token: MARK });
  expect(await envelopes()).not.toContain(MARK);
});

it('scrubs an uncaught error taken by the phone’s global handler', async () => {
  errorUtils.getGlobalHandler()(bundleError(`uncaught ${MARK}`, RangeError), false);
  const payload = await expectScrubbed();
  expect(payload.exception.values[0]).toMatchObject({ type: 'RangeError', mechanism: { type: 'generic', handled: true } });
});

it('reads nothing out of a message that was changed after the error was made', async () => {
  const hash = 'entry-0123456789abcdef0123456789abcdef.js';
  const message = `not found\n    at ${MARK} (https://app.example/${hash}:3:4)\n    at ${MARK}b (main.jsbundle:5:6)`;
  const error = new TypeError(message);
  error.stack = `TypeError: ${message}\n    at renderVisit (https://app.example/index.android.bundle:10:5)`;
  error.message = 'changed';
  Sentry.captureException(error);
  await expectScrubbed();
});

it('keeps function names for an error renamed after it was made, and for one without a message', async () => {
  const renamed = new Error('boom');
  renamed.stack = 'Error: boom\n    at renderVisit (https://app.example/index.android.bundle:10:5)';
  renamed.name = 'ApiError';
  const silent = new TypeError('');
  silent.stack = 'TypeError: \n    at openVisit (https://app.example/index.android.bundle:11:5)';
  for (const [error, name] of [[renamed, 'renderVisit'], [silent, 'openVisit']] as const) {
    sent.length = 0;
    Sentry.captureException(error);
    expect((await event()).exception.values[0].stacktrace.frames).toContainEqual(expect.objectContaining({ function: name }));
  }
});

// What the SDK sends without asking `beforeSend` (review-sentry M2): only the transport guard stands in the way.
it('sends no feedback', async () => {
  Sentry.captureFeedback({ message: `${MARK} typed`, email: `${MARK}@example.test`, name: MARK });
  expect(await envelopes()).toBe('');
});

it('sends no session', async () => {
  Sentry.setUser({ id: MARK, ip_address: MARK });
  startSession({ user: { id: MARK } });
  captureSession();
  expect(await envelopes()).toBe('');
});

it('sends nothing from a report of the SDK’s own failure but the safe list', async () => {
  Sentry.withScope((scope) => {
    scope.addEventProcessor(() => {
      throw new Error(`processor failed on ${MARK}`);
    });
    Sentry.captureException(bundleError('processed'));
  });
  expect(await envelopes()).not.toContain(MARK);
});

it('says which version of the app it was', async () => {
  Sentry.captureException(bundleError('release'));
  expect((await expectScrubbed()).release).toBe('mediconnect-mobile@0.1.0');
});

it('sends no version that is not a version number', () => {
  const expoConfig = Constants.expoConfig as { version?: string };
  const { version } = expoConfig;
  expoConfig.version = `1.0 ${MARK}`;
  expect(appRelease()).toBeUndefined();
  expoConfig.version = version;
});
