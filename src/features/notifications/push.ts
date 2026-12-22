/**
 * Push registration (6M-6). The app has no native push module yet (`expo-notifications` is not installed), so the
 * default source has no token and nothing is sent. Adding the module means writing one `PushTokenSource` and passing
 * it in (app)/_layout. The server removes a token itself when its sign-in ends.
 */
import { unwrap } from '@mediconnect/api-client';
import { api, session } from '@/lib/api';

export interface PushTokenSource {
  /** The device's provider token, or null: no module, no permission, or no token yet. */
  getToken(): Promise<{ provider: 'FCM' | 'APNS'; token: string } | null>;
}

export const noPushTokens: PushTokenSource = { getToken: async () => null };

/** True when this phone was registered. A browser session cannot register one. */
export async function registerForPush(source: PushTokenSource = noPushTokens): Promise<boolean> {
  if (session.mode === 'cookie') return false;
  const token = await source.getToken();
  if (!token) return false;
  unwrap(await api.POST('/notifications/device-tokens', { body: token }));
  return true;
}
