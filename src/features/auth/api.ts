/**
 * Auth calls, all against endpoints that exist in the backend contract
 * (openapi/openapi.json). Nothing here invents an endpoint.
 */
import { ApiError, ensureCsrfCookie, newIdempotencyKey, unwrap, type components } from '@mediconnect/api-client';
import Constants from 'expo-constants';
import { api, prepareWrites, session } from '@/lib/api';
import type { SignInAttempt } from '@/lib/session';
import { API_URL, LEGAL_VERSIONS, REQUEST_TIMEOUT_MS, timeoutSignal } from '@/lib/config';
import { deviceInfo } from '@/lib/device';
import { tellOtherTabs } from '@/lib/tabs';
import { isEmail, normalizeMobile } from '@/lib/validation';

export type Account = components['schemas']['AccountResource'];

/** Device row from GET /auth/devices. */
export type Device = components['schemas']['DeviceResource'];

interface SignedIn {
  user: Account;
  device_id: string;
  mfa: { setup_required: boolean; setup_url: string | null };
  /** Native clients only; cookie (web) sign-ins have no tokens. */
  tokens?: { access_token: string | null; refresh_token: string | null };
}

export type SignInResult =
  | { kind: 'signedIn'; user: Account }
  | { kind: 'mfaRequired'; challengeId: string }
  /** leftOpen: web build only, the limited session could not be confirmed as ended. */
  | { kind: 'mfaSetupRequired'; leftOpen: boolean; setupUrl: string | null }
  /** Somebody pressed again since: this answer, whatever it was, says and changes nothing. */
  | { kind: 'dropped' };

function device() {
  const info = deviceInfo();
  return info ? { ...info, app_version: Constants.expoConfig?.version ?? null } : undefined;
}

export function contactField(contact: string): { email: string } | { mobile: string } {
  const value = contact.trim();
  return isEmail(value) ? { email: value } : { mobile: normalizeMobile(value) };
}

/** Ends the server session a sign-in opened; false when it may still be open. */
export async function endLimitedSession(accessToken: string | null = null): Promise<boolean> {
  try {
    const signal = timeoutSignal();
    await prepareWrites(signal);
    const { response } = await api.POST('/auth/logout', { signal, ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}) });
    // 401: there is no session left to end.
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

const DROPPED: SignInResult = { kind: 'dropped' };

/** One press of Sign in, Verify or Create account (lib/session.ts, "the most recent press wins"). */
async function attempted(send: (attempt: SignInAttempt) => Promise<SignInResult>): Promise<SignInResult> {
  const attempt = session.newAttempt();
  try {
    await prepareWrites(attempt.signal);
    return await send(attempt);
  } catch (error) {
    if (attempt.stale) return DROPPED;
    throw error;
  }
}

async function completeSignIn(data: SignedIn, attempt: SignInAttempt): Promise<SignInResult> {
  // Phones end the session a late answer opened. Web: the whole answer is here, so it was too late to abort.
  if (session.mode === 'token' && attempt.stale) {
    session.endUnused(data.tokens);
    return DROPPED;
  }
  if (data.mfa.setup_required) {
    // Privileged accounts must set up an authenticator first. That flow is not
    // part of the patient app. The server has already opened a session limited to
    // that setup, which needs no password again: end it before saying anything.
    // Web: the browser's cookie is now that limited session, so whoever was signed in here no longer is (V-1).
    if (session.mode === 'cookie' && session.getState().status === 'signedIn') await session.signOut(null);
    const ended = await endLimitedSession(data.tokens?.access_token ?? null);
    // The sign-in replaced this browser's session, whoever it was.
    tellOtherTabs('changed');
    // A phone discards the token here, so nothing is left to use.
    return { kind: 'mfaSetupRequired', leftOpen: !ended && session.mode === 'cookie', setupUrl: data.mfa.setup_url };
  }
  const tokens = data.tokens ? { access_token: data.tokens.access_token, refresh_token: data.tokens.refresh_token, device_id: data.device_id } : null;
  if (!(await session.signIn(tokens, attempt))) return DROPPED;
  session.account = data.user.id;
  tellOtherTabs('changed');
  return { kind: 'signedIn', user: data.user };
}

export function signIn(identifier: string, password: string): Promise<SignInResult> {
  return attempted(async (attempt) => {
    const data = unwrap(await api.POST('/auth/login', { body: { identifier: identifier.trim(), password, device: device() }, signal: attempt.signal })) as
      | SignedIn
      | { mfa_required: true; mfa_challenge_id: string };

    if ('mfa_required' in data) {
      return attempt.stale ? DROPPED : { kind: 'mfaRequired', challengeId: data.mfa_challenge_id };
    }
    return completeSignIn(data, attempt);
  });
}

export function completeMfa(challengeId: string, code: string): Promise<SignInResult> {
  return attempted(async (attempt) => {
    const data = unwrap(await api.POST('/auth/mfa/verify', { body: { mfa_challenge_id: challengeId, code }, signal: attempt.signal })) as SignedIn;
    return completeSignIn(data, attempt);
  });
}

export interface OtpChallenge {
  challenge_id: string;
  channel: 'EMAIL' | 'SMS';
  destination_masked: string;
  expires_at: string;
}

export async function requestRegistrationCode(contact: string): Promise<OtpChallenge> {
  await prepareWrites();
  return unwrap(await api.POST('/auth/otp', { body: { purpose: 'REGISTER', ...contactField(contact) } }));
}

export async function requestPasswordResetCode(contact: string): Promise<OtpChallenge> {
  await prepareWrites();
  return unwrap(await api.POST('/auth/forgot-password', { body: contactField(contact) })) as OtpChallenge;
}

/**
 * Remembers the verification token of a code that was already checked. The
 * server accepts each code once, so a retry after a failed reset (for example a
 * password found in a data breach) must reuse the token, not the code.
 */
export interface VerifiedCode {
  key?: string;
  token?: string;
}

/** Verifies the emailed or texted code, then sets the new password (two calls, one user action). */
export async function resetPassword(
  input: { contact: string; challengeId: string; code: string; password: string; password_confirmation: string },
  verified: VerifiedCode = {},
): Promise<void> {
  const key = `${input.challengeId}:${input.code.trim()}`;
  if (verified.key !== key || !verified.token) {
    verified.token = await verifyCode(input.challengeId, input.code.trim());
    verified.key = key;
  }

  await prepareWrites();
  try {
    unwrap(
      await api.POST('/auth/reset-password', {
        body: { ...contactField(input.contact), verification_token: verified.token, password: input.password, password_confirmation: input.password_confirmation },
      }),
    );
  } catch (error) {
    // An expired or rejected token cannot be retried: the next attempt checks the code again.
    if (error instanceof ApiError && 'verification_token' in error.errors) {
      verified.key = undefined;
      verified.token = undefined;
    }
    throw error;
  }
}

/** Step 1 of a contact change: the current password, then a code to the new address. */
export async function requestContactChangeCode(contact: string, currentPassword: string): Promise<OtpChallenge> {
  await prepareWrites();
  return unwrap(await api.POST('/auth/contact/otp', { body: { ...contactField(contact), current_password: currentPassword } })) as OtpChallenge;
}

/**
 * Step 2: verifies the code (once; a retry reuses the token, see VerifiedCode)
 * and puts the new address on the account. Other devices are signed out.
 */
export async function confirmContactChange(input: { contact: string; challengeId: string; code: string }, verified: VerifiedCode = {}): Promise<Account> {
  const key = `${input.challengeId}:${input.code.trim()}`;
  if (verified.key !== key || !verified.token) {
    verified.token = await verifyCode(input.challengeId, input.code.trim());
    verified.key = key;
  }

  await prepareWrites();
  try {
    return unwrap(await api.PUT('/auth/contact', { body: { ...contactField(input.contact), verification_token: verified.token } }));
  } catch (error) {
    if (error instanceof ApiError && 'verification_token' in error.errors) {
      verified.key = undefined;
      verified.token = undefined;
    }
    throw error;
  }
}

export async function verifyCode(challengeId: string, code: string): Promise<string> {
  await prepareWrites();
  const data = unwrap(await api.POST('/auth/otp/verify', { body: { challenge_id: challengeId, code } }));
  return data.verification_token;
}

export interface RegistrationInput {
  contact: string;
  verificationToken: string;
  first_name: string;
  middle_name?: string;
  last_name: string;
  date_of_birth: string;
  password: string;
  password_confirmation: string;
}

export function register(input: RegistrationInput): Promise<SignInResult> {
  return attempted(async (attempt) => {
    const body = {
      ...contactField(input.contact),
      verification_token: input.verificationToken,
      first_name: input.first_name,
      middle_name: input.middle_name || null,
      last_name: input.last_name,
      date_of_birth: input.date_of_birth,
      password: input.password,
      password_confirmation: input.password_confirmation,
      // The versions the app displayed (config.ts); the server refuses stale ones.
      accept_privacy_notice_version: LEGAL_VERSIONS.privacyNotice,
      accept_terms_version: LEGAL_VERSIONS.terms,
      device: device(),
    } as components['schemas']['RegisterRequest'];

    const data = unwrap(await api.POST('/auth/register', { body, signal: attempt.signal })) as unknown as SignedIn;
    return completeSignIn(data, attempt);
  });
}

export async function fetchMe(): Promise<Account> {
  return unwrap(await api.GET('/auth/me'));
}

export async function fetchDevices(): Promise<Device[]> {
  return unwrap(await api.GET('/auth/devices'));
}

export async function signOutDevice(deviceId: string): Promise<void> {
  await prepareWrites();
  unwrap(await api.DELETE('/auth/devices/{deviceId}', { params: { path: { deviceId } } }));
}

/** No answer, or a server error: the write may or may not have happened. */
export function noAnswer(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= 500;
}

/** Signed-in change of password. Other devices are signed out; this one stays. */
export async function changePassword(body: components['schemas']['ChangePasswordRequest']): Promise<void> {
  const signal = timeoutSignal();
  try {
    await prepareWrites(signal);
  } catch (error) {
    // Nothing has left yet, so this is not "may or may not have changed".
    if (error instanceof ApiError && error.status < 500) throw error;
    throw new ApiError(0, { code: 'NOT_SENT', message: 'We could not reach MediConnect, so nothing was sent. Check your connection and try again.' });
  }
  unwrap(await api.POST('/auth/change-password', { body, signal }));
}

/** Neither the deletion request nor the question about it got a usable answer. */
export class DeletionUnconfirmed extends Error {}

/** The date of a deletion the server holds under this receipt, or null when it says it has none. */
async function askDeletion(receipt: string): Promise<string | null> {
  const signal = timeoutSignal();
  // Not prepareWrites: the account may already be signed out. A fresh CSRF cookie, because deletion ends the old session.
  if (session.mode === 'cookie') await ensureCsrfCookie(API_URL, (input, init) => fetch(input, { ...init, signal }));
  const data = unwrap(await api.POST('/auth/account/deletion-status', { body: { receipt }, signal }));
  return data.received ? data.deletion_scheduled_for : null;
}

/**
 * Requests account deletion (D-38). The server signs out every device at
 * once; locally the session ends with the deletion date to show on sign-in.
 * The session module keeps the receipt of a request that got no answer: the server is asked
 * about it, because signing in to look would cancel the deletion.
 */
export async function requestAccountDeletion(currentPassword: string): Promise<string> {
  let asked = session.epoch;
  let scheduled = session.deletionReceipt ? await askDeletion(session.deletionReceipt).catch(() => null) : null;
  if (!scheduled) {
    const signal = timeoutSignal();
    await prepareWrites(signal);
    asked = session.epoch;
    /** Nothing was sent with this receipt before, so a refusal of any kind settles it. */
    const first = !session.deletionReceipt;
    const receipt = (session.deletionReceipt ??= newIdempotencyKey());
    tellOtherTabs('deleting');
    try {
      scheduled = unwrap(await api.POST('/auth/account/deletion-request', { body: { current_password: currentPassword, receipt }, signal })).deletion_scheduled_for;
    } catch (error) {
      if (!noAnswer(error)) {
        // A repeat refused with 401 or 429 says nothing about the request before it; a wrong password (422) does.
        if (first || (error as ApiError).status === 422) {
          session.deletionReceipt = null;
          tellOtherTabs('kept');
        }
        throw error;
      }
      scheduled = await askDeletion(receipt).catch(() => null);
      if (!scheduled) throw new DeletionUnconfirmed();
    }
  }
  session.deletionReceipt = null;
  // Someone else signed in meanwhile: this answer must not end their session.
  if (session.epoch !== asked && session.getState().status === 'signedIn') return scheduled;
  await session.signOut('deletionRequested', scheduled);
  // Not "signed out": if the answer is late, the browser's cookie may be someone else's by now. They ask the server.
  tellOtherTabs('changed');
  return scheduled;
}

/** The session ended with a deletion unanswered: ask once. Without an answer the warning stays. */
export async function settleDeletion(): Promise<void> {
  const receipt = session.deletionReceipt;
  if (!receipt) return;
  const asked = session.epoch;
  let scheduled: string | null;
  try {
    scheduled = await askDeletion(receipt);
  } catch {
    return;
  }
  if (session.deletionReceipt !== receipt || session.epoch !== asked) return;
  session.deletionReceipt = null;
  if (scheduled) await session.signOut('deletionRequested', scheduled);
}

/**
 * Ends the session.
 * Phones delete their tokens and show signed out first, then tell the server.
 * Web build: the cookie is HttpOnly, so only the server can end it. Without its answer
 * (success, or 401 for "no session left") this throws and the person stays signed in.
 */
export async function signOut(): Promise<void> {
  if (session.mode === 'cookie') {
    // A time limit, so a stalled connection leaves a retry and not a spinner.
    const signal = timeoutSignal();
    await prepareWrites(signal);
    const { response, error } = await api.POST('/auth/logout', { signal });
    if (!response.ok && response.status !== 401) throw new ApiError(response.status, error);
    await session.signOut('user');
    tellOtherTabs();
    return;
  }
  await session.signOutAndRevoke(timeoutSignal());
}

/** 'dropped': somebody may have signed in meanwhile. 'otherSignedIn': the browser's session is not the one this screen is about. */
export type LeftBrowser = 'done' | 'failed' | 'dropped' | 'otherSignedIn';

/** Whose session an /auth/me answer is, and the name to show for it. */
async function openAccount(response: Response): Promise<{ id: string; name: string | null }> {
  const account = ((await response.json()) as { data: Account }).data;
  const name = [account.profile?.first_name, account.profile?.last_name].filter(Boolean).join(' ');
  return { id: account.id, name: name || account.email || null };
}

/**
 * Web build: end the browser's session, from a signed-out screen or the refused cover. The sign-out names
 * nobody, so it first asks whose session this is (review-6w11 m-1): it goes only while the server still refuses
 * it, or while it is the same account the signed-out screen is about.
 */
export async function signOutThisBrowser(): Promise<LeftBrowser> {
  const leaving = session.startLeaving();
  const { signal } = leaving;
  let late = false;
  const limit = setTimeout(() => {
    late = true;
    leaving.abort();
  }, REQUEST_TIMEOUT_MS);
  const stopped = (): LeftBrowser => (late ? 'failed' : 'dropped');
  try {
    const who = await session.whoAmI(signal);
    if (signal.aborted) return stopped();
    if (who.ok) {
      const found = await openAccount(who);
      if (signal.aborted) return stopped();
      const signedOut = session.getState().status === 'signedOut';
      if (!signedOut) return 'otherSignedIn';
      if (found.id !== session.openAccount?.id) {
        session.openAccount = found;
        await session.signOut('stillOpen');
        return 'otherSignedIn';
      }
    } else if (who.status !== 401 && who.status !== 403) return 'failed';
    // 401: there is no session left to end.
    if (who.status !== 401) {
      // Not prepareWrites: an account the server refuses is never confirmed, and this request names none.
      await ensureCsrfCookie(API_URL, (input, init) => fetch(input, { ...init, signal }));
      if (signal.aborted) return stopped();
      const { response } = await api.POST('/auth/logout', { signal, fetch: session.endAnySession });
      if (signal.aborted) return stopped();
      if (!response.ok && response.status !== 401) return 'failed';
    }
  } catch {
    return signal.aborted ? stopped() : 'failed';
  } finally {
    clearTimeout(limit);
  }
  await session.signOut('endedHere');
  tellOtherTabs();
  return 'done';
}

/** Web build, after "Sign in instead": what the server says about this browser now. */
export async function checkOpenSession(): Promise<'open' | 'ended' | 'unanswered'> {
  const asked = session.epoch;
  try {
    const response = await session.whoAmI(timeoutSignal());
    if (response.status === 401) return 'ended';
    if (!response.ok) return 'unanswered';
    const found = await openAccount(response);
    // Signed in or out while the answer was being read (HAG-173): it is about an earlier session.
    if (session.epoch !== asked) return 'unanswered';
    // Somebody else than before: a sign-out pressed for the earlier one stops here.
    if (session.openAccount && session.openAccount.id !== found.id) session.stopLeaving();
    session.openAccount = found;
    return 'open';
  } catch {
    return 'unanswered';
  }
}

/**
 * Web build: is there a valid session cookie? Only a 401 means no. Anything else
 * without a success (429, 5xx, no network, no answer in time) throws.
 */
export async function hasCookieSession(): Promise<boolean> {
  const asked = session.epoch;
  const id = await fetchSessionAccountId();
  // A sign-in meanwhile named its own account.
  if (session.epoch === asked) session.account = id;
  return id !== null;
}

async function fetchSessionAccountId(): Promise<string | null> {
  const response = await session.whoAmI(timeoutSignal());
  if (response.status === 401) return null;
  if (!response.ok) throw new ApiError(response.status, undefined);
  return ((await response.json()) as { data: Account }).data.id;
}

/**
 * Web build, when the tab is shown again: the cookie may have ended, or changed hands, in another tab.
 * No answer ends nothing, and nor does a refusal (403).
 */
export async function recheckCookieSession(): Promise<'unchanged' | 'unanswered' | 'refused' | 'ended' | 'otherAccount'> {
  const shown = session.account;
  const asked = session.epoch;
  const doubt = session.doubtNumber;
  let now: string | null;
  try {
    now = await fetchSessionAccountId();
  } catch (error) {
    if (session.epoch !== asked) return 'unchanged';
    // 403: the server answered, and will not serve this account.
    return error instanceof ApiError && error.status === 403 ? 'refused' : 'unanswered';
  }
  // Signed out or in here meanwhile: the answer is about an earlier session.
  if (session.epoch !== asked || session.getState().status !== 'signedIn') return 'unchanged';
  if (now === null) return 'ended';
  if (shown !== null && now !== shown) return 'otherAccount';
  session.confirmAccount(doubt);
  return 'unchanged';
}
