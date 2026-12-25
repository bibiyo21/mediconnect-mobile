/**
 * Error tracking (Sentry). Off unless EXPO_PUBLIC_SENTRY_DSN is set when the app is built: without it nothing of
 * Sentry's is in the bundle (the require below and metro.config.js) and nothing is initialised or sent. Its native code
 * is linked into no build (package.json). What may leave the app is decided in `scrub.ts`.
 */
type Sdk = typeof import('./sdk');

let sdk: Sdk | null = null;

/** Called once, when the app starts. */
export function startErrorReporting(): void {
  if (sdk) return;
  // Keep the literal env read around the require: Metro then drops the SDK from a build without a DSN.
  if (process.env.EXPO_PUBLIC_SENTRY_DSN) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded = require('./sdk') as Sdk;
      loaded.start(process.env.EXPO_PUBLIC_SENTRY_DSN);
      sdk = loaded;
    } catch {
      // Reporting is never worth a crash.
    }
  }
}

/** For an error the app caught itself (the error boundary); uncaught ones are picked up by the SDK. */
export function reportError(error: unknown): void {
  try {
    sdk?.report(error);
  } catch {
    // Reporting is never worth a crash.
  }
}
