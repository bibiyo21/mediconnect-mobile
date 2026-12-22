/**
 * A visit link opened while signed out is kept until sign-in. Only the visit id, only in memory; the server still
 * decides who may read it. A deliberate sign-out forgets it. A session found expired while a visit is in view keeps it.
 */
import { Linking } from 'react-native';
import { session } from './api';

let pending: string | null = null;
let open: string | null = null;

/** The visit screen in view. Returns the cleanup for when it leaves. */
export function viewingVisit(id: string): () => void {
  open = id;
  return () => {
    if (open === id) open = null;
  };
}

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
  // A stored token counts as signed in at start, so the link was cleared before the server said the session is over.
  if (status === 'signedOut' && signOutReason === 'expired') pending = open ?? pending;
  previous = status;
});

// Read at once: on the web the address changes as soon as the signed-out screen shows.
Linking.getInitialURL()
  ?.then(rememberLink)
  .catch(() => undefined);
Linking.addEventListener('url', ({ url }) => rememberLink(url));
