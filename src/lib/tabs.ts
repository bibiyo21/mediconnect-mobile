/**
 * Web build: tells the other tabs at once that this browser was signed out. Only that fact is sent.
 */
import { Platform } from 'react-native';

const channel = Platform.OS === 'web' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mediconnect.session') : null;

/** False: this browser cannot tell its tabs, so a tab shown again is covered until the server answered. */
export const canTellTabs = channel !== null;

export const tellOtherTabs = () => channel?.postMessage('signedOut');

export function onSignOutElsewhere(listener: () => void): () => void {
  if (!channel) return () => undefined;
  channel.addEventListener('message', listener);
  return () => channel.removeEventListener('message', listener);
}
