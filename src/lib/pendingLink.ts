/**
 * A visit link opened while signed out is kept until sign-in. Only the visit id, only in memory; the server still
 * decides who may read it. A deliberate sign-out forgets it.
 */
import { Linking } from 'react-native';
import { session } from './api';

let pending: string | null = null;

export const visitIdIn = (url: string | null | undefined): string | null => /(?:^|\/)appointments\/([0-9a-zA-Z-]+)\/?(?:[?#]|$)/.exec(url ?? '')?.[1] ?? null;

export function rememberLink(url: string | null | undefined): void {
  // Signed in, the router opens the link itself.
  if (session.getState().status !== 'signedIn') pending = visitIdIn(url) ?? pending;
}

export function takePendingVisit(): string | null {
  const id = pending;
  pending = null;
  return id;
}

let previous = session.getState().status;
session.subscribe(({ status, signOutReason }) => {
  // Restored as signed in: the router already shows the link. Signed out on purpose: forget it.
  if ((previous === 'restoring' && status === 'signedIn') || (status === 'signedOut' && signOutReason !== null && signOutReason !== 'expired')) pending = null;
  previous = status;
});

// Read at once: on the web the address changes as soon as the signed-out screen shows.
Linking.getInitialURL()
  ?.then(rememberLink)
  .catch(() => undefined);
Linking.addEventListener('url', ({ url }) => rememberLink(url));
