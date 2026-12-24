import type { Href } from 'expo-router';
import { fetchVisit } from '@/features/appointments/api';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import type { Target } from './target';

/**
 * The screen a notification is about. A doctor gets the same visit notices as the patient, so for a doctor
 * account the visit is read first: their own visit opens their calendar. Without an answer this throws: the
 * patient's screen, with the patient's actions, is never a guess for a doctor.
 */
export async function targetHref(target: NonNullable<Target>, isDoctor: boolean): Promise<Href> {
  if (target.screen === 'presence') return '/doctor/presence';
  if (target.screen === 'earnings') return '/doctor/earnings';
  if (target.screen === 'invitations') return '/clinic-invitations' as Href;
  if (target.screen === 'walkin') return `/walkin/${target.id}` as Href;
  if (isDoctor) {
    const [visit, doctor] = await Promise.all([fetchVisit(target.id), fetchMyDoctorProfile()]);
    if (visit.doctor.id === doctor?.id) return '/doctor/appointments';
  }
  return `/appointments/${target.id}` as Href;
}
