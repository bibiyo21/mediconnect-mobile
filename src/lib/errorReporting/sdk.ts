import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { appRelease, safeEnvelope, scrubEvent } from './scrub';

/**
 * The only integrations used: uncaught errors and rejections (phones, then web) and duplicate removal. Anything else the
 * SDK would add by itself (breadcrumbs, device and app context, page address, sessions, tracing) stays out.
 */
const INTEGRATIONS = ['ReactNativeErrorHandlers', 'GlobalHandlers', 'Dedupe'];

export function options(dsn: string): Sentry.ReactNativeOptions {
  return {
    dsn,
    environment: String(Constants.expoConfig?.extra?.variant ?? 'development'),
    release: appRelease(),
    // JavaScript errors only. The native SDK sends its own crashes and context without passing `beforeSend`, and
    // nothing about it can be proven without a native build.
    enableNative: false,
    autoInitializeNativeSdk: false,
    enableNativeNagger: false,
    integrations: (defaults) => defaults.filter((integration) => INTEGRATIONS.includes(integration.name)),
    // No breadcrumbs are kept, so nothing of an earlier account can be in them.
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: scrubEvent,
    beforeSendTransaction: () => null,
    sendDefaultPii: false,
    sendClientReports: false,
    enableLogs: false,
    enableMetrics: false,
  };
}

/**
 * Puts the safe list in front of the transport the SDK chose: everything it sends goes through `send`, what skips
 * `beforeSend` included (feedback, sessions, the SDK's reports of its own failures). Without a transport to guard,
 * reporting is switched off.
 */
function guard(): void {
  const transport = Sentry.getClient()?.getTransport();
  if (!transport) {
    void Sentry.close();
    return;
  }
  const send = transport.send.bind(transport);
  transport.send = (envelope) => {
    const safe = safeEnvelope(envelope);
    return safe ? send(safe) : Promise.resolve({});
  };
}

/** `overrides` is for tests: the transport that keeps the bytes. */
export function start(dsn: string, overrides?: Sentry.ReactNativeOptions): void {
  Sentry.init({ ...options(dsn), ...overrides });
  guard();
}

export function report(error: unknown): void {
  Sentry.captureException(error);
}
