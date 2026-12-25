/**
 * Visits this session knows are approved by hand: booked so, or refused payment for that reason. No appointment read says it.
 * Kept in the query cache only, so it is gone at sign-out.
 */
import { skipToken, useQuery, type QueryClient } from '@tanstack/react-query';

const key = (appointmentId: string) => ['by-hand', appointmentId] as const;

export function rememberByHand(queryClient: QueryClient, appointmentId: string) {
  queryClient.setQueryDefaults(['by-hand'], { gcTime: Infinity });
  queryClient.setQueryData(key(appointmentId), true);
}

export const useByHand = (appointmentId: string) => useQuery<boolean>({ queryKey: key(appointmentId), queryFn: skipToken }).data === true;

export const AFTER_PAYING = 'After you pay, the clinic must still approve your request.';
export const PAY_GONE_BY_HAND = 'This visit can no longer be paid for here. The clinic may not have enough time left to answer before it. Book another time, or contact the clinic.';
