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

/** Web build only: Sanctum's CSRF cookie before the first write. */
export async function prepareWrites(signal?: AbortSignal): Promise<void> {
  if (session.mode === 'cookie') {
    const asked = session.epoch;
    await ensureCsrfCookie(API_URL, signal ? (input, init) => fetch(input, { ...init, signal }) : undefined);
    // Signed out or in while waiting: the write that follows would be sent as the next person.
    if (session.epoch !== asked) throw signInChanged();
  }
}
