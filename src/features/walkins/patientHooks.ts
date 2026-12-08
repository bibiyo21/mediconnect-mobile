import { ApiError } from '@mediconnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { myWalkinKeys } from './keys';
import { fetchJoinPreview, fetchMyEntries, fetchMyEntry } from './patientApi';

const PREVIEW_REFRESH_MS = 60_000;

/**
 * Whether this service has an open walk-in queue the app may join. No hint covers a queue the patient has not joined,
 * so it refreshes on a fixed interval, live or not. A 422 (not a walk-in service) stops the polling.
 */
export function useJoinPreview(serviceId: string | null | undefined) {
  return useQuery({
    queryKey: myWalkinKeys.preview(serviceId ?? ''),
    queryFn: () => fetchJoinPreview(serviceId as string),
    enabled: Boolean(serviceId),
    refetchInterval: (query) => (query.state.error instanceof ApiError && query.state.error.status === 422 ? false : PREVIEW_REFRESH_MS),
    retry: false,
  });
}

/** One of the patient's own entries. Hints invalidate it; the poll covers a socket that is not live. */
export function useMyEntry(id: string | null | undefined) {
  const { refetchInterval } = useRealtimeStatus();
  return useQuery({
    queryKey: myWalkinKeys.entry(id ?? ''),
    queryFn: () => fetchMyEntry(id as string),
    enabled: Boolean(id),
    refetchInterval,
  });
}

/** The patient's own entries for today (used to find a live place again). */
export function useMyEntries(enabled: boolean) {
  const { refetchInterval } = useRealtimeStatus();
  return useQuery({ queryKey: myWalkinKeys.mine, queryFn: fetchMyEntries, refetchInterval, enabled });
}
