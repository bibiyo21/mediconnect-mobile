import { statusOf } from '../copy';

const row = (verification_status: string, over: object = {}) => ({ verification_status, expired: false, effective_from: '2026-01-01', ...over });

describe('acceptance status wording', () => {
  it('says only a verified, started, unended row is seen by patients', () => {
    expect(statusOf(row('VERIFIED'), '2026-12-23').text).toContain('Patients can see it on your profile');
    for (const status of ['SELF_REPORTED', 'PENDING', 'SOMETHING_NEW']) {
      const s = statusOf(row(status), '2026-12-23');
      expect(`${s.label} ${s.text}`).toBe('Waiting for review Not verified. Patients do not see it.');
    }
    expect(statusOf(row('VERIFIED', { expired: true }), '2026-12-23').label).toBe('Ended');
    expect(statusOf(row('VERIFIED', { effective_from: '2027-01-01' }), '2026-12-23').label).toBe('Verified, not started');
    expect(statusOf(row('REJECTED'), '2026-12-23').open).toBe(false);
  });
});
