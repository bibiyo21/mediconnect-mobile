import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { scrubEvent } from './scrub';

/**
 * The only integrations used: uncaught errors and rejections (phones, then web) and duplicate removal. Anything else the
 * SDK would add by itself (breadcrumbs, device and app context, page address, sessions, tracing) stays out.
 */
const INTEGRATIONS = ['ReactNativeErrorHandlers', 'GlobalHandlers', 'Dedupe'];

export function options(dsn: string): Sentry.ReactNativeOptions {
  return {
    dsn,
    environment: String(Constants.expoConfig?.extra?.variant ?? 'development'),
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

export function start(dsn: string): void {
  Sentry.init(options(dsn));
}

export function report(error: unknown): void {
  Sentry.captureException(error);
}
