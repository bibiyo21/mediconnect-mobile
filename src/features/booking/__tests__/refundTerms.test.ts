/** Booking fees increment 10: what the accepted terms return (booking-fees-wording-4.md). Every amount is the server's. */
import { cancellationOutcome, freeCancelText, moveCancelNote, when, type CancellationPreview } from '@/features/appointments/copy';
import { outcome as paymentOutcome } from '@/features/payments/copy';
import { cancellationBeforeApproval, cancellationText, missedVisitText, termChanges, type Terms } from '../terms';
import { anAppointment, aPayment, someTerms } from '../../../../testing/contract';

const php = (amount: number) => ({ amount, currency: 'PHP' });
const NOW = Date.parse('2026-12-26T00:00:00Z');
const UNTIL = '2030-01-14T01:00:00Z';
const PAST = '2026-12-20T01:00:00Z';
const cancellation = (over: Partial<Terms['cancellation']> = {}): Terms['cancellation'] => ({ rule: 'DEADLINE', free_cancellation_hours: 24, free_cancel_until: UNTIL, kept_after_deadline: php(20000), ...over });
const noShow = (over: Partial<Terms['no_show']> = {}): Terms['no_show'] => ({ late_grace_minutes: 15, refund_percent: 0, kept: php(20000), ...over });
const atClinic = { choice: 'CLINIC' as const, online_due: php(0), at_clinic_due: php(65000) };
const say = (over: Partial<Terms['cancellation']>) => cancellationText(someTerms({ cancellation: cancellation(over) }), undefined, NOW);
const PROVIDER = ' If the clinic or doctor cancels, nothing is kept.';

describe('before booking: what a cancel returns', () => {
  it.each<[string, Partial<Terms['cancellation']>]>([
    ['free', { rule: 'FREE' }],
    ['a deadline without a fee', {}],
    ['not refundable without a fee', { rule: 'NON_REFUNDABLE' }],
  ])('keeps nothing: %s', (_, over) => {
    expect(say({ ...over, kept_after_deadline: php(0) })).toBe('If you cancel before your visit starts, nothing is kept. If you paid online, cancelling sends a refund request for all the money you paid, which staff must approve.');
  });

  it('names the deadline and what is kept after it', () => {
    expect(say({})).toBe(`You can cancel for free until ${when(UNTIL)}. If you paid online, cancelling before then sends a refund request for all the money you paid. If you cancel later, ₱200.00 of it is not returned, and the refund request is for the rest, if you paid more. Staff must approve a refund request.${PROVIDER}`);
  });

  it('says that the deadline has passed', () => {
    expect(say({ free_cancel_until: PAST })).toBe(`Free cancellation for this time ended on ${when(PAST)}. If you paid online and cancel, ₱200.00 is not returned. If you paid more, cancelling sends a refund request for the rest, which staff must approve.${PROVIDER}`);
  });

  it('says that the fee is not refundable, also after the approval sentence', () => {
    const over = { rule: 'NON_REFUNDABLE' as const, free_cancel_until: null };
    expect(say(over)).toBe(`The reservation fee is not refundable. If you paid online and cancel, ₱200.00 is not returned. If you paid more, cancelling sends a refund request for the rest, which staff must approve.${PROVIDER}`);
    expect(cancellationBeforeApproval(someTerms({ cancellation: cancellation(over) }), undefined, NOW)).toMatch(/^If you cancel before the clinic answers, all the money you paid is returned\. After the clinic approves: the reservation fee is not refundable\./);
  });

  it('shows no amount where every way, or the chosen way, is paid at the clinic', () => {
    const NOTHING = 'You can cancel until your visit starts. You pay nothing online, so there is nothing to refund.';
    for (const free_cancel_until of [UNTIL, PAST, null]) {
      const terms = someTerms({ payment_options: [atClinic], cancellation: cancellation({ free_cancel_until }) });
      expect(cancellationText(terms, atClinic, NOW)).toBe(NOTHING);
      expect(missedVisitText(terms, atClinic)).toBeNull();
    }
  });

  it('says what a missed visit keeps, and nothing where it keeps nothing', () => {
    expect(missedVisitText(someTerms({ no_show: noShow({ late_grace_minutes: 30, kept: php(10000) }) }), undefined)).toBe('If you do not come, the clinic can record a missed visit from 30 minutes after the start. Then ₱100.00 of the money you paid online is not returned.');
    expect(missedVisitText(someTerms({ no_show: noShow({ kept: php(0) }) }), undefined)).toBeNull();
  });
});

describe('the terms changed', () => {
  const changes = (before: Partial<Terms>, after: Partial<Terms>) => termChanges(
    someTerms({ cancellation: cancellation(), no_show: noShow(), ...before }),
    someTerms({ cancellation: cancellation(), no_show: noShow(), ...after, terms_hash: 'hash-2' }),
  );

  it('names what is kept after a late cancel and a missed visit, and the grace time', () => {
    expect(changes({}, { cancellation: cancellation({ kept_after_deadline: php(30000) }), no_show: noShow({ kept: php(0), late_grace_minutes: 30 }) })).toEqual([
      'Not returned if you cancel late: was ₱200.00, now ₱300.00',
      'Not returned if you do not come: was ₱200.00, now none',
      'The clinic can now record a missed visit from 30 minutes after the start.',
    ]);
  });

  it('names a fee that is now never returned, and a new end of free cancellation', () => {
    expect(changes({ cancellation: cancellation({ kept_after_deadline: php(0) }) }, { cancellation: cancellation({ rule: 'NON_REFUNDABLE', free_cancel_until: null }) })).toEqual([
      'The reservation fee is now not refundable if you cancel.',
      'Not returned if you cancel: was none, now ₱200.00',
    ]);
    expect(changes({ cancellation: cancellation({ rule: 'NON_REFUNDABLE', free_cancel_until: null }) }, {})).toEqual([`Free cancellation now ends ${when(UNTIL)}`]);
  });

  it('names no end of free cancellation where nothing is kept after it', () => {
    const free = (free_cancel_until: string) => ({ cancellation: cancellation({ free_cancel_until, kept_after_deadline: php(0) }) });
    expect(changes(free(UNTIL), free(PAST))).toEqual(['The clinic’s booking rules changed.']);
  });

  it.each<[string, Partial<Terms>]>([
    ['an HMO visit', { payer_type: 'HMO', payment_options: [] }],
    ['a visit paid at the clinic', { payment_options: [atClinic] }],
  ])('says no refund line for %s', (_, who) => {
    expect(changes(who, { ...who, cancellation: cancellation({ rule: 'NON_REFUNDABLE', free_cancel_until: null, kept_after_deadline: php(30000) }), no_show: noShow({ kept: php(30000) }) })).toEqual(['The clinic’s booking rules changed.']);
  });
});

describe('cancelling and moving a booked visit', () => {
  const preview = (refund_eligibility: CancellationPreview['refund_eligibility'], amount: number | null, free_cancel_until: string | null): CancellationPreview => ({ refund_eligibility, refund_request_amount: amount === null ? null : php(amount), free_cancel_until });
  const outcome = (p: CancellationPreview) => cancellationOutcome(p, php(65000));

  it('says that the reservation fee is kept where part is returned, and that free cancellation ended', () => {
    expect(outcome(preview('PARTIAL', 45000, PAST))).toBe('The reservation fee is not returned. Cancelling will open a refund request for ₱450.00. Staff must approve it before any money is returned.');
    expect(freeCancelText(preview('PARTIAL', 45000, PAST))).toBe(`Free cancellation ended on ${when(PAST)}.`);
  });

  it('does not speak of a free period where the fee is never returned', () => {
    expect(outcome(preview('NONE', null, null))).toBe('The reservation fee is not returned. Cancelling will not open a refund request. If you have paid, contact the clinic.');
    expect(freeCancelText(preview('NONE', null, null))).toBeNull();
    expect(freeCancelText(preview('PARTIAL', 45000, null))).toBeNull();
  });

  it('gives no warning about moving where nothing can be lost', () => {
    const starts_at = '2030-01-14T01:00:00Z';
    const note = (free_cancel_until: string | null) => moveCancelNote(anAppointment({ starts_at, cancellation_preview: preview('FULL', 45000, free_cancel_until) }));
    expect(note(null)).toBe('');
    expect(note(starts_at)).toBe('');
    expect(note('2030-01-13T01:00:00Z')).toMatch(/Free cancellation is counted from the new time/);
  });
});

it('words the refund of a missed visit without saying that the patient cancelled', () => {
  const said = paymentOutcome(aPayment({ status: 'PAID', appointment_status: 'NO_SHOW', paid_at: PAST, refund: { status: 'REQUESTED', amount: php(45000), reason_code: 'PATIENT_NO_SHOW' } }));
  expect(said.text).toBe('We received your GCash payment of ₱650.00. A refund of ₱450.00 is requested and waits for staff approval. No money has been returned yet.');
});
