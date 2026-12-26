/** Waiting, ended and waived visits (booking fees increment 19, second part). Texts: docs/decisions/booking-fees-wording-2.md. */
import { cancellationOutcome, statusLabel } from '../copy';
import { stateText, waivedText } from '../money';
import { anAppointment } from '../../../../testing/contract';

const php = (amount: number) => ({ amount, currency: 'PHP' });
const X = '14 January 2030, 11:00 AM (Philippine time)';
const refund = (status: 'REQUESTED' | 'APPROVED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED' | 'CLOSED') => ({ status, reason_code: 'BOOKING_NOT_APPROVED' as const, amount: php(20000) });
const paid = anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z', due_at_clinic: php(45000), paid_online: php(20000) });

it('a paid request says the money arrived, and after the deadline that all of it returns', () => {
  expect(stateText(paid, Date.parse('2030-01-13T00:00:00Z'))).toBe(`We received your payment. Your visit is not confirmed yet. The clinic has until ${X} to answer. If it does not, the request ends and all the money you paid is returned.`);
  expect(stateText(paid, Date.parse('2030-01-14T03:00:00Z'))).toBe(`The clinic had until ${X} to answer. This request is ending. You do not have a visit. All the money you paid is returned.`);
});

const declined = anAppointment({ status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED' });
const unanswered = anAppointment({ status: 'EXPIRED', expiry_reason: 'CLINIC_DID_NOT_ANSWER' });
const late = anAppointment({ status: 'EXPIRED', expiry_reason: 'PAYMENT_TOO_LATE_FOR_CLINIC' });

it('says why a request ended, from expiry_reason without any history', () => {
  expect(stateText(unanswered)).toBe('The clinic did not answer in time, so this request ended. You do not have a visit.');
  expect(stateText(late)).toBe('Your payment came too late for the clinic to answer before the visit, so this request ended. You do not have a visit.');
  expect(statusLabel(unanswered)).toBe('Not answered in time');
  expect(statusLabel(late)).toBe('Paid too late');
});

it.each([declined, unanswered, late])('words the money only from the refund record ($cancellation_reason $expiry_reason)', (visit) => {
  const base = stateText(visit)!;
  expect(stateText(visit, 0, refund('APPROVED'))).toBe(`${base} The money you paid is being returned.`);
  expect(stateText(visit, 0, refund('PROCESSING'))).toBe(`${base} The money you paid is being returned.`);
  expect(stateText(visit, 0, refund('SUCCEEDED'))).toBe(`${base} The money you paid was returned.`);
  for (const status of ['REQUESTED', 'FAILED', 'REJECTED', 'CLOSED'] as const) expect(stateText(visit, 0, refund(status))).toBe(base);
});

it('says that the staff waived the fee, only where a visit takes or took place', () => {
  const of = (status: ReturnType<typeof anAppointment>['status']) => waivedText(anAppointment({ status, reservation_fee_waived_by_clinic: true }));
  for (const status of ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'INTERRUPTED'] as const) expect(of(status)).toBe('The clinic waived the reservation fee. You pay at the clinic.');
  expect(of('COMPLETED')).toBe('The clinic waived the reservation fee.');
  for (const status of ['CANCELLED', 'EXPIRED', 'NO_SHOW', 'PENDING_PAYMENT', 'PENDING_CONFIRMATION'] as const) expect(of(status)).toBeNull();
  expect(waivedText(anAppointment())).toBeNull();
});

it('the money returns by itself only where the server says so', () => {
  const preview = { refund_eligibility: 'FULL' as const, refund_request_amount: php(20000), free_cancel_until: '2030-01-14T03:00:00Z' };
  expect(cancellationOutcome({ ...preview, refund_by_itself: true }, php(65000), false, php(20000), true)).toBe('Cancelling returns all the money you paid: ₱200.00.');
  expect(cancellationOutcome(preview, php(65000), false, php(20000), true)).toMatch(/Staff must approve/);
});
