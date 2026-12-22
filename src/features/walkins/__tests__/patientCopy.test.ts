import { ApiError } from '@mediconnect/api-client';
import { WalkInError } from '../api';
import { joinOutcome, previewRefusalText, previewWaitLines, STATUS_BODY, STATUS_HEADLINE, waitLines, rangeText, ESTIMATE_NOTE, MAY_NOT_BE_SERVED, refusalText, HMO_NOTE, walkinCoverageText, WALKIN_COVERAGE } from '../patientCopy';

const err = (code: string, extra: { reason_code?: string; errors?: Record<string, string[]> } = {}) =>
  new WalkInError(409, { success: false, message: 'server text', errors: extra.errors ?? {}, code, reason_code: extra.reason_code } as never);

describe('joinOutcome: every 409 code from POST /walk-ins', () => {
  it.each([
    ['QUEUE_NOT_STARTED', 'The queue has not started'],
    ['REGISTRATION_NOT_ALLOWED', 'You cannot join from the app'],
    ['QUEUE_CLOSED', 'The queue is closed'],
    ['QUEUE_FULL', 'The queue is full'],
    ['ENTRY_ALREADY_LIVE', 'You are already in this queue'],
    ['DAILY_LIMIT_REACHED', 'Daily limit reached'],
  ])('%s is a screen, not an error', (code, title) => {
    const out = joinOutcome(err(code));
    expect(out.kind).toBe('screen');
    expect(out).toMatchObject({ title });
  });

  it('ENTRY_ALREADY_LIVE carries the entry id so the screen can open it', () => {
    expect(joinOutcome(err('ENTRY_ALREADY_LIVE', { errors: { entry_id: ['en9'] } }))).toMatchObject({ kind: 'screen', entryId: 'en9' });
  });

  it('LATE_RISK_ACK_REQUIRED asks for the acknowledgement; CONCURRENT_MODIFICATION is a short retry message', () => {
    expect(joinOutcome(err('LATE_RISK_ACK_REQUIRED'))).toEqual({ kind: 'late_risk' });
    expect(joinOutcome(err('CONCURRENT_MODIFICATION'))).toMatchObject({ kind: 'message', message: 'The queue is busy. Try again in a moment.' });
  });

  it('a reason code picks the plain sentence, and an unknown one falls back safely', () => {
    expect(joinOutcome(err('QUEUE_CLOSED', { reason_code: 'cutoff_passed' }))).toMatchObject({ message: 'The cutoff time for joining today has passed.' });
    expect(joinOutcome(err('REGISTRATION_NOT_ALLOWED', { reason_code: 'mobile_not_verified' }))).toMatchObject({ message: expect.stringContaining('Verify your mobile number') });
    expect(joinOutcome(err('REGISTRATION_NOT_ALLOWED', { reason_code: 'something_new' }))).toMatchObject({ message: 'You cannot join this queue right now.' });
    expect(joinOutcome(err('DAILY_LIMIT_REACHED', { reason_code: 'live_entries_per_patient' }))).toMatchObject({ message: expect.stringContaining('already has the most places') });
  });

  it('never shows the server text, and a network failure gets the offline sentence', () => {
    expect(JSON.stringify(joinOutcome(err('SOMETHING_ELSE')))).not.toContain('server text');
    expect(joinOutcome(new TypeError('Failed to fetch'))).toMatchObject({ kind: 'message', message: expect.stringContaining('could not reach MediConnect') });
    expect(joinOutcome(new ApiError(429, { success: false, message: 'm', errors: {}, code: 'RATE_LIMITED' } as never))).toMatchObject({ kind: 'message' });
  });
});

describe('copy never overstates', () => {
  it('a range always carries the estimate note, and the late-risk line is added when the server says so', () => {
    const lines = waitLines({ position: 3, min_minutes: 10, max_minutes: 25, is_estimate: true, may_not_be_served_today: true, wait_status: 'ESTIMATED' });
    expect(lines).toEqual(['About 10 to 30 min', ESTIMATE_NOTE, MAY_NOT_BE_SERVED]);
  });

  it('rounds the range outward', () => {
    expect(rangeText({ min_minutes: 13, max_minutes: 27 })).toBe('About 10 to 30 min');
    expect(rangeText({ min_minutes: 15, max_minutes: 40 })).toBe('About 15 to 40 min');
    expect(rangeText({ min_minutes: 0, max_minutes: 0 })).toBe('About 0 to 10 min');
  });

  it('"may not be served today" comes only from the server flag, through the wait lines', () => {
    const fixed = [...Object.values(STATUS_BODY), ...Object.values(STATUS_HEADLINE), JSON.stringify(joinOutcome(err('QUEUE_FULL')))].join(' ').toLowerCase();
    expect(fixed).not.toContain('may not be served');
    const estimate = { position: 1, min_minutes: 10, max_minutes: 20, is_estimate: true, may_not_be_served_today: false, wait_status: 'ESTIMATED' as const };
    expect(waitLines(estimate)).not.toContain(MAY_NOT_BE_SERVED);
    expect(waitLines({ ...estimate, may_not_be_served_today: true })).toContain(MAY_NOT_BE_SERVED);
  });

  it('withheld minutes show no number', () => {
    expect(waitLines({ position: 9, min_minutes: null, max_minutes: null, is_estimate: true, may_not_be_served_today: null, wait_status: 'NOT_AVAILABLE_YET' })).toEqual(['No estimate yet.', ESTIMATE_NOTE]);
    expect(waitLines(null)).toEqual([]);
    expect(previewWaitLines(null)).toEqual([]);
  });

  it('a preview refusal falls back to the queue state', () => {
    expect(previewRefusalText({ remote_refusal_reason_code: null, state_reason_code: 'paused', state: 'PAUSED' })).toBe(refusalText('paused'));
    expect(previewRefusalText({ remote_refusal_reason_code: null, state_reason_code: null, state: 'NOT_STARTED' })).toBe(refusalText('queue_not_started'));
  });

  it('no status line promises a time, coverage or that the doctor will see the patient', () => {
    const all = [...Object.values(STATUS_HEADLINE), ...Object.values(STATUS_BODY)].join(' ').toLowerCase();
    expect(all).not.toMatch(/guarantee|covered|accredit|will be seen|exactly/);
  });

  it('coverage lines never promise coverage, and only VERIFIED speaks of a confirmation as given', () => {
    const statuses = ['REGISTERED', 'WAITING', 'CALLED', 'IN_CONSULTATION', 'SKIPPED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
    for (const key of Object.keys(WALKIN_COVERAGE) as (keyof typeof WALKIN_COVERAGE)[]) {
      for (const status of statuses) {
        const text = walkinCoverageText(status, key).toLowerCase();
        expect(text).not.toMatch(/guarantee|covered|accredit/);
        if (key !== 'VERIFIED') expect(text).not.toContain('as confirmed');
        if (status === 'SKIPPED' || status === 'COMPLETED' || status === 'CANCELLED' || status === 'NO_SHOW') expect(text).not.toContain('keep your place');
      }
    }
  });

  it('the HMO note cannot be read as already confirmed, and a second join says the first payment choice stays', () => {
    expect(HMO_NOTE.startsWith('Only the clinic can confirm HMO coverage.')).toBe(true);
    expect(joinOutcome(err('ENTRY_ALREADY_LIVE'))).toMatchObject({ message: expect.stringContaining('way to pay chosen when it was made') });
  });
});
