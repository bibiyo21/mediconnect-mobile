import { useQuery } from '@tanstack/react-query';
import { fetchDependents, fetchMyProfile } from '@/features/patients/api';
import { userMessage } from '@/lib/errors';
import { fetchCards } from './api';

export const CARDS_KEY = ['hmo-cards'] as const;

export const OFFLINE_MESSAGE = 'You are offline. Connect to the internet to see your HMO cards.';

/** Cards, the patient's own profile and dependents, as one loading / error / offline state. */
export function useCardData() {
  const cards = useQuery({ queryKey: CARDS_KEY, queryFn: fetchCards });
  const profile = useQuery({ queryKey: ['patient-profile'], queryFn: fetchMyProfile });
  const dependents = useQuery({ queryKey: ['dependents'], queryFn: fetchDependents });
  const all = [cards, profile, dependents];
  const retry = () => all.forEach((q) => void q.refetch());

  if (cards.data && profile.data && dependents.data) {
    // A removed dependent's card can linger in the cached list; the server no longer allows anything with it.
    const owners = new Set([profile.data.id, ...dependents.data.map((d) => d.id)]);
    return { status: 'ready' as const, cards: cards.data.filter((c) => owners.has(c.patient_profile_id)), selfId: profile.data.id, dependents: dependents.data };
  }
  const failed = all.find((q) => q.isError);
  if (failed) return { status: 'error' as const, message: userMessage(failed.error), retry };
  if (all.some((q) => q.fetchStatus === 'paused')) return { status: 'error' as const, message: OFFLINE_MESSAGE, retry };
  return { status: 'loading' as const };
}
