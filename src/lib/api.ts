import { createApiClient, ensureCsrfCookie, setIdempotencyKeyMaker } from '@mediconnect/api-client';
import { uuid } from 'expo';
import { Platform } from 'react-native';
import { API_URL } from './config';
import { SessionManager, signInChanged } from './session';

// Phones have no Web Crypto (Hermes): Idempotency-Keys come from the native UUID generator.
// The web build keeps crypto.randomUUID, the shared default.
if (Platform.OS !== 'web') setIdempotencyKeyMaker(() => uuid.v4());

export const session = new SessionManager(API_URL);

/**
 * The one API client for the app. Typed by the backend OpenAPI contract
 * (@mediconnect/api-client); auth is handled by the session's fetch.
 */
export const api = createApiClient({
  baseUrl: API_URL,
  fetch: session.fetch,
  csrf: session.mode === 'cookie',
  credentials: session.mode === 'cookie' ? 'include' : 'omit',
});

/** Web build only, before every write: Sanctum's CSRF cookie, then a confirmed account (lib/session.ts, rules 3 and 6). */
export async function prepareWrites(signal?: AbortSignal): Promise<void> {
  if (session.mode === 'cookie') {
    const asked = session.epoch;
    session.unsent += 1;
    try {
      await ensureCsrfCookie(API_URL, signal ? (input, init) => fetch(input, { ...init, signal }) : undefined);
      const confirmed = await session.accountConfirmed();
      // Signed out, in, or in doubt: the write that follows could be sent as the next person.
      if (session.epoch !== asked) throw signInChanged();
      if (!confirmed) {
        session.refusedWrite = true;
        throw signInChanged('We could not confirm who is signed in, so nothing was sent.');
      }
    } finally {
      session.unsent -= 1;
    }
  }
}
