import { ApiError } from '@mediconnect/api-client';
import type { Membership } from '@/features/hmo/api';
import { cardBlocked, countdownText, inDoubt, keepsKey, refusalText, secondsLeft } from '../flow';

const error = (status: number, code = 'X', errors: Record<string, string[]> = {}) => new ApiError(status, { message: 'Refused.', code, errors });

describe('booking retry rules', () => {
  it('keeps the key while the outcome is unknown or unread', () => {
    for (const e of [new TypeError('offline'), error(500), error(401), error(429), error(409, 'CONCURRENT_MODIFICATION'), error(409, 'IDEMPOTENCY_IN_PROGRESS')]) expect(keepsKey(e)).toBe(true);
    for (const e of [error(409, 'SLOT_UNAVAILABLE'), error(422), error(404)]) expect(keepsKey(e)).toBe(false);
  });

  it('treats only unanswered requests as in doubt', () => {
    expect(inDoubt(new TypeError('offline'))).toBe(true);
    expect(inDoubt(error(503))).toBe(true);
    expect(inDoubt(error(429))).toBe(false);
    expect(inDoubt(error(422))).toBe(false);
  });

  it('shows the field reason of a refusal', () => {
    expect(refusalText(error(422, 'VALIDATION_FAILED', { hmo_membership_id: ['This doctor does not accept that HMO.'] }))).toBe('This doctor does not accept that HMO.');
    expect(refusalText(error(422))).toBe('Refused.');
  });
});

describe('cardBlocked', () => {
  const card = (over: object) => ({ hmo: { id: 'h', name: 'Sample', listed: true }, valid_from: null, valid_until: null, submission: null, ...over }) as unknown as Membership;

  it('allows a listed card valid on the visit date', () => {
    expect(cardBlocked(card({ valid_from: '2026-01-01', valid_until: '2026-12-31' }), '2026-12-31')).toBeNull();
  });

  it('gives the reason a card cannot be used', () => {
    expect(cardBlocked(card({ valid_until: '2026-12-30' }), '2026-12-31')).toBe('it has expired by that date');
    expect(cardBlocked(card({ valid_from: '2027-01-01' }), '2026-12-31')).toBe('it is not valid yet on that date');
    expect(cardBlocked(card({ hmo: null, submission: { status: 'PENDING', pending_review: true } }), '2026-12-31')).toBe('its HMO is not on our list yet');
    expect(cardBlocked(card({ hmo: { id: 'h', name: 'Old', listed: false } }), '2026-12-31')).toBe('its HMO is not listed at the moment');
  });
});

describe('hold countdown', () => {
  it('counts down to zero and no further', () => {
    const at = '2026-12-22T01:10:00Z';
    expect(secondsLeft(at, Date.parse('2026-12-22T01:00:00Z'))).toBe(600);
    expect(secondsLeft(at, Date.parse('2026-12-22T01:11:00Z'))).toBe(0);
    expect(countdownText(65)).toBe('1:05');
  });
});
