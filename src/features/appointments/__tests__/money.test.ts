/** Money lines and waiting texts, from what the server reports only. */
import { cancellationOutcome, moveCancelNote } from '../copy';
import { moneyLines, paysAtClinic, stateText } from '../money';
import { anAppointment } from '../../../../testing/contract';

const php = (amount: number) => ({ amount, currency: 'PHP' });
const lines = (over: Parameters<typeof anAppointment>[0]) => moneyLines(anAppointment(over)).map((l) => `${l.label}: ${l.value}`);

it('lists only amounts the server sent that are more than zero', () => {
  expect(lines({})).toEqual([]);
  expect(lines({ due_at_clinic: php(45000), paid_online: php(20000), due_online: php(0) })).toEqual(['Paid online: ₱200.00', 'To pay at the clinic: ₱450.00']);
  expect(lines({ status: 'PENDING_PAYMENT', due_at_clinic: php(45000), paid_online: php(0), due_online: php(20000) })).toEqual(['Still to pay online: ₱200.00', 'To pay at the clinic: ₱450.00']);
  expect(lines({ due_at_clinic: php(45000), paid_online: null, due_online: null })).toEqual(['To pay at the clinic: ₱450.00']);
  expect(lines({ status: 'CANCELLED', due_at_clinic: php(0) })).toEqual([]);
  expect(lines({ status: 'COMPLETED', due_at_clinic: php(65000) })).toEqual(['Amount for the clinic: ₱650.00']);
});

it('knows a visit with nothing paid online', () => {
  expect(paysAtClinic(anAppointment({ due_at_clinic: php(65000) }))).toBe(true);
  expect(paysAtClinic(anAppointment({ due_at_clinic: php(45000), paid_online: null }))).toBe(false);
  expect(paysAtClinic(anAppointment())).toBe(false);
});

it('says waiting with its deadline, declined, and unanswered', () => {
  expect(stateText(anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z' }))).toBe('Waiting for the clinic to accept. Your visit is not confirmed. The clinic has until 14 January 2030, 11:00 AM (Philippine time) to answer; after that the request expires.');
  expect(stateText(anAppointment({ status: 'CANCELLED', cancellation_reason: 'BOOKING_DECLINED' }))).toBe('The clinic did not accept this booking request, so you do not have this visit.');
  expect(stateText(anAppointment({ status: 'EXPIRED', history: [{ from_status: 'PENDING_CONFIRMATION', to_status: 'EXPIRED', actor_type: 'SYSTEM', reason: 'APPROVAL_EXPIRED', occurred_at: '2030-01-14T03:00:00Z' }] }))).toBe('The clinic did not answer in time, so this request expired and the time was released. You do not have this visit.');
  expect(stateText(anAppointment({ status: 'EXPIRED' }))).toBeNull();
  expect(stateText(anAppointment({ status: 'CANCELLED', cancellation_reason: 'OTHER' }))).toBeNull();
});

it('cancel and move wording for a visit paid at the clinic never speaks of a refund', () => {
  const visit = anAppointment({ due_at_clinic: php(65000) });
  const none = { refund_eligibility: null, refund_request_amount: null, free_cancel_until: null };
  const text = cancellationOutcome(none, visit.fee, paysAtClinic(visit));
  expect(text).toBe('Nothing was paid online for this visit, so cancelling moves no money.');
  expect(moveCancelNote(visit)).toBe('Nothing was paid online for this visit. Moving does not change that: you pay at the clinic.');
  expect(`${text}${moveCancelNote(visit)}`).not.toMatch(/refund|free cancel/i);
  // As before for the rest.
  expect(cancellationOutcome(none, visit.fee)).toBe('Cancelling will not open a refund request. If you have paid, contact the clinic.');
  expect(moveCancelNote(anAppointment())).toMatch(/Free cancellation is counted from the new time/);
});

it('past the deadline no longer says the clinic has time to answer', () => {
  const visit = anAppointment({ status: 'PENDING_CONFIRMATION', confirm_by: '2030-01-14T03:00:00Z' });
  const at = Date.parse('2030-01-14T03:00:00Z');
  expect(stateText(visit, at - 1)).toMatch(/The clinic has until 14 January 2030, 11:00 AM/);
  expect(stateText(visit, at)).toBe('Your visit is not confirmed. The clinic had until 14 January 2030, 11:00 AM (Philippine time) to answer, so the request is expiring.');
});

it('money still held for a visit that will not take place is said to be not returned', () => {
  for (const status of ['CANCELLED', 'EXPIRED', 'NO_SHOW'] as const) {
    expect(lines({ status, due_at_clinic: php(0), paid_online: php(20000), due_online: php(0) })).toEqual(['Paid online, not returned so far: ₱200.00']);
  }
  // Returned in full: the server holds nothing, and nothing is said.
  expect(lines({ status: 'CANCELLED', due_at_clinic: php(0), paid_online: php(0), due_online: php(0) })).toEqual([]);
});
