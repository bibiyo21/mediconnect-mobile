import { useSyncExternalStore } from 'react';
import { session } from '@/lib/api';

/** Current session state (restoring, signedIn, signedOut + why). */
export function useSession() {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}
