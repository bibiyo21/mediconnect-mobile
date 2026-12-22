import { router, type Href } from 'expo-router';
import { fetchVisit } from '@/features/appointments/api';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import type { Target } from './target';

/**
 * Opens the screen a notification is about. A doctor gets the same visit notices as the patient, so for a doctor
 * account the visit is read first: their own visit opens their calendar. Without an answer the visit screen opens,
 * which says what it could not read.
 */
export async function openTarget(target: NonNullable<Target>, isDoctor: boolean): Promise<void> {
  if (target.screen === 'presence') return router.push('/doctor/presence');
  if (target.screen === 'earnings') return router.push('/doctor/earnings');
  if (target.screen === 'walkin') return router.push(`/walkin/${target.id}` as Href);
  if (isDoctor) {
    const mine = await Promise.all([fetchVisit(target.id), fetchMyDoctorProfile()]).then(
      ([visit, doctor]) => visit.doctor.id === doctor?.id,
      () => false,
    );
    if (mine) return router.push('/doctor/appointments');
  }
  router.push(`/appointments/${target.id}` as Href);
}
