import { confirmContactChange, signOut, requestAccountDeletion, register, requestContactChangeCode, requestPasswordResetCode, resetPassword, signIn } from '../api';
import { api, session } from '@/lib/api';
import { tellOtherTabs } from '@/lib/tabs';

jest.mock('@/lib/tabs', () => ({ tellOtherTabs: jest.fn() }));

jest.mock('@/lib/api', () => ({
  api: { POST: jest.fn(), PUT: jest.fn() },
  prepareWrites: jest.fn(async () => undefined),
  session: { newAttempt: jest.fn(() => ({ signal: new AbortController().signal, stale: false })), endUnused: jest.fn(), getState: jest.fn(() => ({ status: 'signedOut' })), signIn: jest.fn(async () => true), signOut: jest.fn(async () => undefined), signOutAndRevoke: jest.fn(async () => undefined) },
}));

const user = { id: 'u1', email: 'a@example.test', mobile_masked: null, email_verified: true, mobile_verified: false, status: 'ACTIVE', locale: 'en', roles: ['PATIENT'], profile: null };
const ok = (data: unknown, status = 200) => ({ data: { success: true, data }, response: new Response(null, { status }) });

const registration = { contact: 'a@example.test', verificationToken: 't', first_name: 'A', last_name: 'B', date_of_birth: '1990-05-17', password: 'abcdefgh12', password_confirmation: 'abcdefgh12' };

describe('auth api', () => {
  beforeEach(() => jest.clearAllMocks());

  it('signs in a cookie (web) session whose response has no tokens', async () => {
    jest.mocked(api.POST).mockResolvedValue(ok({ user, device_id: 'd1', mfa: { setup_required: false } }, 201) as never);

    await expect(register(registration)).resolves.toEqual({ kind: 'signedIn', user });
    expect(session.signIn).toHaveBeenCalledWith(null, expect.anything());
  });

  it('hands native tokens to the session', async () => {
    jest.mocked(api.POST).mockResolvedValue(ok({ user, device_id: 'd1', mfa: { setup_required: false }, tokens: { access_token: 'a', refresh_token: 'r' } }) as never);

    await signIn('a@example.test', 'pw');
    expect(session.signIn).toHaveBeenCalledWith({ access_token: 'a', refresh_token: 'r', device_id: 'd1' }, expect.anything());
  });

  it('tells the other tabs that who is signed in changed, and not before', async () => {
    jest.mocked(api.POST).mockResolvedValueOnce(ok({ mfa_required: true, mfa_challenge_id: 'c1', mfa_challenge_expires_at: 'x' }) as never).mockResolvedValue(ok({ user, device_id: 'd1', mfa: { setup_required: false } }) as never);
    await signIn('a@example.test', 'pw');
    expect(tellOtherTabs).not.toHaveBeenCalled();
    await signIn('a@example.test', 'pw');
    expect(tellOtherTabs).toHaveBeenCalledWith('changed');
  });

  it('returns the MFA challenge without signing in', async () => {
    jest.mocked(api.POST).mockResolvedValue(ok({ mfa_required: true, mfa_challenge_id: 'c1', mfa_challenge_expires_at: 'x' }) as never);

    await expect(signIn('a@example.test', 'pw')).resolves.toEqual({ kind: 'mfaRequired', challengeId: 'c1' });
    expect(session.signIn).not.toHaveBeenCalled();
  });

  it('does not sign in a privileged account that still needs MFA setup', async () => {
    jest.mocked(api.POST).mockResolvedValue(ok({ user, device_id: 'd1', mfa: { setup_required: true, setup_url: null }, tokens: { access_token: 'limited', refresh_token: null } }) as never);

    await expect(signIn('admin@example.test', 'pw')).resolves.toEqual({ kind: 'mfaSetupRequired', leftOpen: false, setupUrl: null });
    expect(session.signIn).not.toHaveBeenCalled();
    // The limited session is ended with its own token (M-1 / m-1 of review-6m5).
    expect(jest.mocked(api.POST).mock.calls[1]).toMatchObject(['/auth/logout', { headers: { Authorization: 'Bearer limited' } }]);
  });

  it.each([['cookie', true], ['token', false]] as const)('%s: an unanswered end of the limited session is left open only on the web', async (mode, leftOpen) => {
    Object.assign(session, { mode });
    jest.mocked(api.POST).mockResolvedValueOnce(ok({ user, device_id: 'd1', mfa: { setup_required: true, setup_url: 'https://console.example.test/mfa/setup' } }) as never).mockRejectedValueOnce(new TypeError('offline'));
    await expect(signIn('admin@example.test', 'pw')).resolves.toEqual({ kind: 'mfaSetupRequired', leftOpen, setupUrl: 'https://console.example.test/mfa/setup' });
    Object.assign(session, { mode: undefined });
  });

  it.each([['cookie', 1], ['token', 0]] as const)('%s: a two-step setup answer while someone is signed in ends their session only where it was replaced', async (mode, ends) => {
    Object.assign(session, { mode });
    jest.mocked(session.getState).mockReturnValue({ status: 'signedIn', signOutReason: null });
    jest.mocked(api.POST).mockResolvedValueOnce(ok({ user, device_id: 'd1', mfa: { setup_required: true, setup_url: null } }) as never).mockResolvedValue(ok({}) as never);
    await signIn('admin@example.test', 'pw');
    expect(session.signOut).toHaveBeenCalledTimes(ends);
    // Before the limited session is ended: that request must not name the earlier account.
    if (ends) expect(jest.mocked(session.signOut).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(api.POST).mock.invocationCallOrder[1]);
    Object.assign(session, { mode: undefined });
    jest.mocked(session.getState).mockReturnValue({ status: 'signedOut', signOutReason: null });
  });

  it('sends the displayed legal versions and normalizes a mobile number', async () => {
    jest.mocked(api.POST).mockResolvedValue(ok({ user, device_id: 'd1', mfa: { setup_required: false } }, 201) as never);

    await register({ ...registration, contact: '0917 123 4567' });
    const body = (jest.mocked(api.POST).mock.calls[0] as unknown as [string, { body: Record<string, unknown> }])[1].body;
    expect(body).toMatchObject({ mobile: '09171234567', accept_terms_version: 'draft-2026-11', accept_privacy_notice_version: 'draft-2026-11' });
    expect(body).not.toHaveProperty('email');
  });
});

describe('password reset', () => {
  beforeEach(() => jest.clearAllMocks());

  it('requests a reset code for a normalised mobile number', async () => {
    jest.mocked(api.POST).mockResolvedValue({ data: { success: true, data: { challenge_id: 'c1', channel: 'SMS', destination_masked: '•••4567', expires_at: 'x' } }, response: new Response(null, { status: 202 }) } as never);

    await expect(requestPasswordResetCode('0917 123 4567')).resolves.toMatchObject({ challenge_id: 'c1' });
    expect(jest.mocked(api.POST).mock.calls[0]).toEqual(['/auth/forgot-password', { body: { mobile: '09171234567' } }]);
  });

  it('verifies the code first, then resets with the verification token, without signing in', async () => {
    jest
      .mocked(api.POST)
      .mockResolvedValueOnce(ok({ verification_token: 'v'.repeat(64), expires_in_minutes: 10 }) as never)
      .mockResolvedValueOnce(ok({}) as never);

    await resetPassword({ contact: 'a@example.test', challengeId: 'c1', code: '123456', password: 'abcdefgh12', password_confirmation: 'abcdefgh12' });

    const calls = jest.mocked(api.POST).mock.calls as unknown as [string, { body: Record<string, unknown> }][];
    expect(calls.map((c) => c[0])).toEqual(['/auth/otp/verify', '/auth/reset-password']);
    expect(calls[1][1].body).toEqual({ email: 'a@example.test', verification_token: 'v'.repeat(64), password: 'abcdefgh12', password_confirmation: 'abcdefgh12' });
    expect(session.signIn).not.toHaveBeenCalled();
  });

  it('reuses the checked code on a retry instead of sending the used code again', async () => {
    const weak = { error: { success: false, message: 'Validation failed', code: 'VALIDATION_FAILED', errors: { password: ['The given password has appeared in a data leak.'] } }, response: new Response(null, { status: 422 }) };
    jest
      .mocked(api.POST)
      .mockResolvedValueOnce(ok({ verification_token: 't'.repeat(64), expires_in_minutes: 10 }) as never)
      .mockResolvedValueOnce(weak as never)
      .mockResolvedValueOnce(ok({}) as never);
    const verified = {};
    const input = { contact: 'a@example.test', challengeId: 'c1', code: '123456', password: 'leakedpass1', password_confirmation: 'leakedpass1' };

    await expect(resetPassword(input, verified)).rejects.toThrow('Validation failed');
    await resetPassword({ ...input, password: 'freshpass42', password_confirmation: 'freshpass42' }, verified);

    const calls = jest.mocked(api.POST).mock.calls as unknown as [string, { body: Record<string, unknown> }][];
    expect(calls.map((c) => c[0])).toEqual(['/auth/otp/verify', '/auth/reset-password', '/auth/reset-password']);
    expect(calls[2][1].body.verification_token).toBe('t'.repeat(64));
  });

  it('checks the code again when it changes or when the token was rejected', async () => {
    const expired = { error: { success: false, message: 'This verification has expired.', code: 'VALIDATION_FAILED', errors: { verification_token: ['This verification has expired.'] } }, response: new Response(null, { status: 422 }) };
    jest
      .mocked(api.POST)
      .mockResolvedValueOnce(ok({ verification_token: 'a'.repeat(64), expires_in_minutes: 10 }) as never)
      .mockResolvedValueOnce(expired as never)
      .mockResolvedValueOnce(ok({ verification_token: 'b'.repeat(64), expires_in_minutes: 10 }) as never)
      .mockResolvedValueOnce(ok({}) as never);
    const verified = {};
    const input = { contact: 'a@example.test', challengeId: 'c1', code: '123456', password: 'abcdefgh12', password_confirmation: 'abcdefgh12' };

    await expect(resetPassword(input, verified)).rejects.toThrow('This verification has expired.');
    await resetPassword({ ...input, challengeId: 'c2', code: '654321' }, verified);

    const calls = jest.mocked(api.POST).mock.calls as unknown as [string, { body: Record<string, unknown> }][];
    expect(calls.map((c) => c[0])).toEqual(['/auth/otp/verify', '/auth/reset-password', '/auth/otp/verify', '/auth/reset-password']);
    expect(calls[3][1].body.verification_token).toBe('b'.repeat(64));
  });

  it('does not call reset when the code is wrong', async () => {
    jest.mocked(api.POST).mockResolvedValueOnce({ error: { success: false, message: 'The code is invalid.', code: 'VALIDATION_FAILED', errors: { code: ['The code is invalid.'] } }, response: new Response(null, { status: 422 }) } as never);

    await expect(resetPassword({ contact: 'a@example.test', challengeId: 'c1', code: '000000', password: 'abcdefgh12', password_confirmation: 'abcdefgh12' })).rejects.toThrow('The code is invalid.');
    expect(api.POST).toHaveBeenCalledTimes(1);
  });
});

describe('contact change', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sends the new mobile (normalised) with the current password', async () => {
    jest.mocked(api.POST).mockResolvedValue({ data: { success: true, data: { challenge_id: 'c1', channel: 'SMS', destination_masked: '•••4567', expires_at: 'x' } }, response: new Response(null, { status: 202 }) } as never);

    await requestContactChangeCode('0918 123 4567', 'my-password-1');
    expect(jest.mocked(api.POST).mock.calls[0]).toEqual(['/auth/contact/otp', { body: { mobile: '09181234567', current_password: 'my-password-1' } }]);
  });

  it('verifies once and reuses the token when saving is retried', async () => {
    const clash = { error: { success: false, message: 'Validation failed', code: 'VALIDATION_FAILED', errors: { email: ['This address cannot be used.'] } }, response: new Response(null, { status: 422 }) };
    jest.mocked(api.POST).mockResolvedValueOnce(ok({ verification_token: 'k'.repeat(64), expires_in_minutes: 10 }) as never);
    jest.mocked(api.PUT).mockResolvedValueOnce(clash as never).mockResolvedValueOnce(ok(user) as never);
    const verified = {};
    const input = { contact: 'new@example.test', challengeId: 'c1', code: '123456' };

    await expect(confirmContactChange(input, verified)).rejects.toThrow('Validation failed');
    await expect(confirmContactChange(input, verified)).resolves.toEqual(user);

    expect(api.POST).toHaveBeenCalledTimes(1);
    const puts = jest.mocked(api.PUT).mock.calls as unknown as [string, { body: Record<string, unknown> }][];
    expect(puts.map((c) => c[1].body)).toEqual([
      { email: 'new@example.test', verification_token: 'k'.repeat(64) },
      { email: 'new@example.test', verification_token: 'k'.repeat(64) },
    ]);
  });
});

describe('account deletion', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sends the password and ends the local session with the deletion date', async () => {
    jest.mocked(api.POST).mockResolvedValue({ data: { success: true, data: { deletion_scheduled_for: '2026-12-18T03:00:00Z' } }, response: new Response(null, { status: 202 }) } as never);

    await expect(requestAccountDeletion('my-password-1')).resolves.toBe('2026-12-18T03:00:00Z');
    expect(jest.mocked(api.POST).mock.calls[0]).toEqual(['/auth/account/deletion-request', { body: { current_password: 'my-password-1', receipt: expect.any(String) }, signal: expect.any(AbortSignal) }]);
    expect(session.signOut).toHaveBeenCalledWith('deletionRequested', '2026-12-18T03:00:00Z');
  });

  it('keeps the session when the password is wrong', async () => {
    jest.mocked(api.POST).mockResolvedValue({ error: { success: false, message: 'Validation failed', code: 'VALIDATION_FAILED', errors: { current_password: ['The password is incorrect.'] } }, response: new Response(null, { status: 422 }) } as never);

    await expect(requestAccountDeletion('wrong')).rejects.toThrow('Validation failed');
    expect(session.signOut).not.toHaveBeenCalled();
  });
});

describe('sign out', () => {
  const answer = (status: number) => ({ error: status < 300 ? undefined : { code: 'X', message: 'm' }, response: new Response(null, { status }) });
  const as = (mode: 'cookie' | 'token') => Object.assign(session, { mode });
  beforeEach(() => jest.clearAllMocks());
  afterAll(() => Object.assign(session, { mode: undefined }));

  it.each([200, 401])('web: a %i answer signs out', async (status) => {
    as('cookie');
    jest.mocked(api.POST).mockResolvedValue(answer(status) as never);
    await signOut();
    expect(session.signOut).toHaveBeenCalledWith('user');
  });

  it.each([419, 500])('web: a %i answer keeps the person signed in', async (status) => {
    as('cookie');
    jest.mocked(api.POST).mockResolvedValue(answer(status) as never);
    await expect(signOut()).rejects.toMatchObject({ status });
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it('web: no answer keeps the person signed in', async () => {
    as('cookie');
    jest.mocked(api.POST).mockRejectedValue(new TypeError('offline'));
    await expect(signOut()).rejects.toThrow('offline');
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it('phone: hands the whole sign-out to the session, which drops the tokens first', async () => {
    as('token');
    await signOut();
    expect(session.signOutAndRevoke).toHaveBeenCalledWith(expect.anything());
    expect(api.POST).not.toHaveBeenCalled();
  });
});

it('review-6m7 M-1: a deletion answered after someone else signed in does not end their session', async () => {
  jest.clearAllMocks();
  Object.assign(session, { epoch: 1, getState: () => ({ status: 'signedIn' }) });
  jest.mocked(api.POST).mockImplementation((async () => {
    Object.assign(session, { epoch: 2 });
    return { data: { success: true, data: { deletion_scheduled_for: '2026-12-18T03:00:00Z' } }, response: new Response(null, { status: 202 }) };
  }) as never);
  await requestAccountDeletion('my-password-1');
  expect(session.signOut).not.toHaveBeenCalled();
});
