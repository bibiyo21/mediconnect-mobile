import { endQuestion, statusOf } from '../copy';

const row = (verification_status: string, over: object = {}) => ({ verification_status, expired: false, effective_from: '2026-01-01', ...over });

describe('acceptance status wording', () => {
  it('says only a verified, started, unended row is seen by patients', () => {
    expect(statusOf(row('VERIFIED'), '2026-12-23').text).toContain('Shown to patients while your profile, the HMO and the plan are active');
    for (const status of ['SELF_REPORTED', 'PENDING', 'SOMETHING_NEW']) {
      const s = statusOf(row(status), '2026-12-23');
      expect(`${s.label} ${s.text}`).toBe('Waiting for review Not verified. Patients do not see it.');
    }
    expect(statusOf(row('VERIFIED', { expired: true }), '2026-12-23').label).toBe('Ended');
    expect(statusOf(row('VERIFIED', { effective_from: '2027-01-01' }), '2026-12-23').label).toBe('Verified, not started');
    expect(statusOf(row('REJECTED'), '2026-12-23').open).toBe(false);
  });
});

it('ending a row that waits for review is not said to take anything away from patients', () => {
  expect(endQuestion(row('SELF_REPORTED'), 'Sample HMO', '2026-12-23')).toBe('This withdraws your request for Sample HMO. Patients do not see it now.');
  expect(endQuestion(row('VERIFIED'), 'Sample HMO', '2026-12-23')).toContain('Patients will no longer see');
  expect(statusOf(row('VERIFIED', { effective_from: '2027-01-01' }), '2026-12-23').text).toContain('while your profile, the HMO and the plan are active');
});

it('ending a verified row that has not started does not say patients see it now (review-7m4b n-1)', () => {
  expect(endQuestion(row('VERIFIED', { effective_from: '2027-01-01' }), 'Sample HMO', '2026-12-23')).toContain('Patients will not see');
});
