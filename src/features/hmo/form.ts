/** Card form values, client checks and request bodies. The server stays authoritative. */
import { z } from 'zod';
import type { CardChanges, Membership, NewCard } from './api';

export const RELATIONSHIP_OPTIONS = [
  { value: '', label: 'Not sure' },
  { value: 'SELF', label: 'This is the principal member' },
  { value: 'SPOUSE', label: 'Spouse' },
  { value: 'CHILD', label: 'Child' },
  { value: 'PARENT', label: 'Parent' },
  { value: 'OTHER', label: 'Other' },
] as const;

type Relationship = NonNullable<NewCard['relationship_to_principal']>;

const optionalDate = z
  .string()
  .refine((v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v) === true), 'Enter the date as YYYY-MM-DD.');

export function cardSchema(adding: boolean) {
  return z
    .object({
      patient_profile_id: z.string(),
      hmo_id: z.string(),
      hmo_submission_id: z.string(),
      hmo_plan_id: z.string(),
      membership_number: z.string().refine((v) => {
        // As the server reads it (MembershipNumber::from): full-width characters and any dash are accepted.
        const bare = v.normalize('NFKC').replace(/[\s\p{Pd}]/gu, '');
        return bare === '' ? !adding && v.trim() === '' : /^[A-Za-z0-9]{4,40}$/.test(bare);
      }, adding ? 'Enter the card number: 4 to 40 letters or digits.' : 'Use 4 to 40 letters or digits, or leave it blank.'),
      member_name: z.string().trim().min(2, 'Enter the name on the card.').max(200),
      relationship_to_principal: z.string(),
      principal_member_id: z.string(),
      valid_from: optionalDate,
      valid_until: optionalDate,
    })
    .refine((v) => !adding || v.hmo_id !== '' || v.hmo_submission_id !== '', { path: ['hmo_id'], message: 'Choose an HMO, or send us its name if it is not listed.' });
}

export type CardForm = z.infer<ReturnType<typeof cardSchema>>;

export function toForm(card: Membership | null, selfId: string): CardForm {
  return {
    patient_profile_id: card?.patient_profile_id ?? selfId,
    hmo_id: card?.hmo?.id ?? '',
    hmo_submission_id: card && !card.hmo ? (card.submission?.id ?? '') : '',
    hmo_plan_id: card?.plan?.id ?? '',
    membership_number: '',
    member_name: card?.member_name ?? '',
    relationship_to_principal: card?.relationship_to_principal ?? '',
    principal_member_id: card?.principal_member_id ?? '',
    valid_from: card?.valid_from ?? '',
    valid_until: card?.valid_until ?? '',
  };
}

/** The server takes a principal's card only under the same HMO (or the same submission). */
export function principalCards(cards: Membership[], values: Pick<CardForm, 'hmo_id' | 'hmo_submission_id'>, editingId?: string): Membership[] {
  return cards.filter(
    (c) =>
      c.id !== editingId &&
      (values.hmo_submission_id ? !c.hmo && c.submission?.id === values.hmo_submission_id : values.hmo_id !== '' && c.hmo?.id === values.hmo_id),
  );
}

/** The principal card to send: only for a dependent member, and only one that is still offered. */
export function chosenPrincipal(values: CardForm, offered: Membership[]): string {
  const dependent = values.relationship_to_principal !== '' && values.relationship_to_principal !== 'SELF';
  return dependent && offered.some((c) => c.id === values.principal_member_id) ? values.principal_member_id : '';
}

export function toNewCard(v: CardForm, principal: string): NewCard {
  return {
    patient_profile_id: v.patient_profile_id,
    ...(v.hmo_submission_id ? { hmo_submission_id: v.hmo_submission_id } : { hmo_id: v.hmo_id }),
    hmo_plan_id: v.hmo_plan_id || null,
    membership_number: v.membership_number.trim(),
    member_name: v.member_name.trim(),
    relationship_to_principal: (v.relationship_to_principal || null) as Relationship | null,
    principal_member_id: principal || null,
    valid_from: v.valid_from || null,
    valid_until: v.valid_until || null,
  };
}

/** Only what changed: a card in use by an open coverage check refuses changes to what the clinic saw. */
export function toChanges(card: Membership, v: CardForm, principal: string): CardChanges {
  const number = v.membership_number.trim();
  const before = toForm(card, card.patient_profile_id);
  return {
    ...(number ? { membership_number: number } : {}),
    ...(v.member_name.trim() !== before.member_name ? { member_name: v.member_name.trim() } : {}),
    ...(v.hmo_plan_id !== before.hmo_plan_id ? { hmo_plan_id: v.hmo_plan_id || null } : {}),
    ...(v.relationship_to_principal !== before.relationship_to_principal
      ? { relationship_to_principal: (v.relationship_to_principal || null) as Relationship | null }
      : {}),
    // Only when the patient changed it: a principal card that merely dropped out of the list must not be cleared.
    ...((v.principal_member_id !== before.principal_member_id || v.relationship_to_principal !== before.relationship_to_principal) && principal !== before.principal_member_id ? { principal_member_id: principal || null } : {}),
    ...(v.valid_from !== before.valid_from ? { valid_from: v.valid_from || null } : {}),
    ...(v.valid_until !== before.valid_until ? { valid_until: v.valid_until || null } : {}),
  };
}
