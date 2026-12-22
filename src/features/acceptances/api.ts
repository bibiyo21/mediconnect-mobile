/** The signed-in doctor's own HMO acceptances (/doctors/{doctorId}/accepted-hmos). Nothing is public until MediConnect verifies it. */
import type { components } from '@mediconnect/api-client';
import { api, prepareWrites } from '@/lib/api';
import { take } from '@/features/walkins/api';

export type Acceptance = components['schemas']['AcceptanceResource'];

export interface NewAcceptance {
  hmoId: string;
  /** '' means every plan. */
  planId: string;
  loa: 'yes' | 'no' | '';
  from: string;
  until: string;
}

export async function fetchAcceptances(doctorId: string): Promise<Acceptance[]> {
  return take<Acceptance[]>(await api.GET('/doctors/{doctorId}/accepted-hmos/records', { params: { path: { doctorId } } }));
}

/** Online only: in-person acceptance is added by the clinic. */
export async function addOnlineAcceptance(doctorId: string, form: NewAcceptance, key: string): Promise<Acceptance> {
  await prepareWrites();
  const body = {
    hmo_id: form.hmoId,
    hmo_plan_id: form.planId || null,
    consultation_type: 'ONLINE' as const,
    effective_from: form.from,
    effective_until: form.until || null,
    loa_required: form.loa ? form.loa === 'yes' : null,
  };
  return take<Acceptance>(await api.POST('/doctors/{doctorId}/accepted-hmos', { params: { path: { doctorId }, header: { 'Idempotency-Key': key } }, body }));
}

export async function endAcceptance(doctorId: string, id: string): Promise<void> {
  await prepareWrites();
  take(await api.DELETE('/doctors/{doctorId}/accepted-hmos/{id}', { params: { path: { doctorId, id } } }));
}
