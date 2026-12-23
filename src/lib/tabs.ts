/**
 * Web build: tells the other tabs at once that the browser's session ended or changed. No account data is sent.
 */
import { Platform } from 'react-native';

const channel = Platform.OS === 'web' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mediconnect.session') : null;

/** 'signedOut': someone signed out here. 'changed': ask the server who is signed in now. 'deleting' / 'kept': a deletion was asked for here, or was refused. */
export type TabNews = 'signedOut' | 'changed' | 'deleting' | 'kept';

/** False: this browser cannot send its tabs a message, so a tab shown again is covered until the server answered. */
export const canTellTabs = channel !== null;

export const tellOtherTabs = (news: TabNews = 'signedOut') => channel?.postMessage(news);

export function onTabNews(listener: (news: TabNews) => void): () => void {
  if (!channel) return () => undefined;
  const onMessage = (event: MessageEvent) => listener(event.data as TabNews);
  channel.addEventListener('message', onMessage);
  return () => channel.removeEventListener('message', onMessage);
}
