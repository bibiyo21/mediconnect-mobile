import type { Membership } from '../api';
import { cardWarning } from '../api';
import { cardSchema, chosenPrincipal, principalCards, toChanges, toForm, toNewCard } from '../form';

const card: Membership = {
  id: 'c1', patient_profile_id: 'p1', hmo: { id: 'h1', name: 'Sample HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null,
  membership_number_masked: '••••4321', member_name: 'Ana Reyes', relationship_to_principal: null as unknown as string,
  principal_member_id: null as unknown as string, valid_from: null, valid_until: '2027-01-31', expired: false,
  verification_status: 'UNVERIFIED', coverage_requires_manual_confirmation: true,
};

describe('card form', () => {
  it('needs an HMO and a well-formed number when adding, and allows a blank number when editing', () => {
    const blank = toForm(null, 'p1');
    const adding = cardSchema(true).safeParse({ ...blank, member_name: 'Ana', membership_number: '12' });
    expect(adding.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['membership_number', 'hmo_id']));
    expect(cardSchema(true).safeParse({ ...blank, hmo_submission_id: 's1', member_name: 'Ana', membership_number: 'AB-12 34' }).success).toBe(true);
    expect(cardSchema(false).safeParse(toForm(card, 'p1')).success).toBe(true);
    expect(cardSchema(false).safeParse({ ...toForm(card, 'p1'), valid_until: '2027-02-30' }).success).toBe(false);
  });

  it('accepts the dashes and full-width characters the server accepts', () => {
    for (const membership_number of ['AB–1234', 'AB—1234', 'ＡＢ１２３４']) {
      expect(cardSchema(false).safeParse({ ...toForm(card, 'p1'), membership_number }).success).toBe(true);
    }
    expect(cardSchema(false).safeParse({ ...toForm(card, 'p1'), membership_number: 'AB_1234' }).success).toBe(false);
  });

  it('sends only what changed', () => {
    expect(toChanges(card, toForm(card, 'p1'), '')).toEqual({});
    expect(toChanges(card, { ...toForm(card, 'p1'), membership_number: ' 99887766 ', valid_until: '' }, '')).toEqual({ membership_number: '99887766', valid_until: null });
  });

  it('sends one of hmo_id or hmo_submission_id', () => {
    const body = toNewCard({ ...toForm(null, 'p1'), hmo_submission_id: 's1', membership_number: '1234', member_name: 'Ana' }, '');
    expect(body).toMatchObject({ patient_profile_id: 'p1', hmo_submission_id: 's1', hmo_plan_id: null, principal_member_id: null });
    expect(body).not.toHaveProperty('hmo_id');
  });

  it('offers a principal card only under the same HMO and only for a dependent member', () => {
    const values = { ...toForm(null, 'p2'), hmo_id: 'h1', principal_member_id: 'c1' };
    const offered = principalCards([card], values);
    expect(offered).toHaveLength(1);
    expect(principalCards([card], { hmo_id: 'h2', hmo_submission_id: '' })).toHaveLength(0);
    expect(principalCards([card], values, 'c1')).toHaveLength(0);
    expect(chosenPrincipal({ ...values, relationship_to_principal: 'CHILD' }, offered)).toBe('c1');
    expect(chosenPrincipal({ ...values, relationship_to_principal: 'SELF' }, offered)).toBe('');
  });

  it('never words an unlisted HMO as accredited', () => {
    expect(cardWarning(card)).toBeNull();
    expect(cardWarning({ ...card, hmo: { ...card.hmo!, regulator_not_listed: true } })).toContain('cannot be used for a new booking');
    expect(cardWarning({ ...card, hmo: null, submission: { id: 's', submitted_name: 'X', status: 'PENDING_REVIEW', pending_review: true } })).toContain('not a listed or accredited');
  });
});
