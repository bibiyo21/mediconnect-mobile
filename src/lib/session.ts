/**
 * Session lifecycle for the patient app (D-04).
 *
 * Native (iOS/Android): short-lived access token in memory, rotating refresh
 * token in SecureStore. Every refresh token works once and the server treats
 * reuse as theft, so refreshes are single-flight: concurrent 401s wait for the
 * same refresh instead of each spending the token.
 *
 * Web build: Sanctum session cookie; nothing is stored by this module.
 *
 * THE WEB SESSION RULES (review-7m4b). Change them here, with a test, and nowhere else.
 *  1. No screen or feature signs out on a 401. Every request goes through `fetch` below, which decides.
 *  2. A 401 is a doubt, not a verdict: `fetch` announces it (`onDoubt`) and SessionProvider covers the tab and asks
 *     GET /auth/me (`whoAmI`). 401 there ends the session; 200 uncovers. No success elsewhere ever cancels a doubt:
 *     public endpoints answer 200 without a session.
 *  3. Nothing sent or answered under an earlier sign-in (`epoch`) reaches the app, on the web and on phones: a success
 *     is thrown away, a 401 is no doubt, a check's answer does not count, and a request still waiting for a token
 *     renewal or a CSRF cookie is not sent. Sign-in requests, logout and the deletion request keep their answers.
 *  4. Not doubts: sign-in requests and sign-out (the caller's own answer), and STEP_UP_REQUIRED.
 *  5. One check at a time. A doubt during a check asks once more after it, never alongside it. A check that said 401
 *     is taken back only by a later success.
 *  6. No write while the account is in doubt (review-6m8 M-1). Every check started, and so every "changed" message,
 *     raises a second number (`doubtAccount`); only an answer "same account" to a check sent after it clears that.
 *     A write waits for the running check (`accountConfirmed`, called by `prepareWrites`) and is stopped unless the
 *     account was confirmed. A check that fails covers the page. A tab shown again or a window focused starts one.
 *     Only the server can stop a write when nothing here started a check (a sign-in on another site address).
 *  7. Every request names the account the tab shows (`X-Account-Id`), except the check itself (`whoAmI`), "Sign out
 *     of this browser" (`endAnySession`: it means whatever session the browser holds) and while no account is known. The server refuses another account's with 409 ACCOUNT_CHANGED, before it reads or writes;
 *     that is a doubt like rule 2, and the request is never sent again. Phones send no such header: their own bearer
 *     token names the account, nothing else can change it, and after a restart they do not know the id.
 *  8. Web and phones: an answer MFA_REQUIRED marks the session (`mfaOwed`); the signed-in layout then shows the
 *     two-step notice instead of its screens, so nothing more is asked.
 *     Phones hear it from a token renewal (a new clinic manager): 200 with `setup_required`, a limited access token
 *     and no refresh token. The limited token is kept in memory only, the stored token is deleted and never sent
 *     again (the server would treat it as theft), and the session is marked with the setup address. Sign out revokes
 *     with the limited token. It cannot be renewed: any other 401 to a request sent with it ends the session, and after
 *     a restart the app is signed out. Realtime gets no token.
 *     Web: GET /auth/me has the same check as every other route, so rule 2 ends a limited session and no notice stays.
 *     A web session already signed in in full is limited at its next request, unless it gave the code itself.
 *
 * THE MOST RECENT PRESS WINS (verify-phone20 V-1, web and phones): every press of Sign in, Verify or Create account
 * takes a `newAttempt`, and an older one is dropped. Web: its request is aborted, so its cookie does not arrive.
 * Phones: its answer is let in, stored nowhere, and the session it opened is ended on the server (`endUnused`).
 * Web, too late to abort (the whole answer is already here): the browser's session is that answer's, so it goes in.
 * `signIn` is the only way in, takes one sign-in after the other, and first signs out whoever is signed in, so
 * everything of theirs goes; a phone then ends that session on the server too. No ending is ever waited for.
 *
 * ACCOUNT DELETION WITHOUT AN ANSWER (review-6m10 m-2, web and phones): signing in cancels a deletion, so while the
 * receipt of an unanswered request is held here, an ended session never says "please sign in again". It is forgotten
 * on the next sign-in, on an answer, or on reload. Memory only.
 */
import { ApiError } from '@mediconnect/api-client';
import { Platform } from 'react-native';
import { timeoutSignal } from './config';
import { tokenStore, type StoredSession } from './tokenStore';

export type SessionStatus = 'restoring' | 'signedOut' | 'signedIn' | 'unavailable';
export type SignOutReason =
  | 'user'
  | 'expired'
  | 'deletionRequested'
  /** A deletion was asked for and no answer arrived: signing in would cancel it, if the server has it. */
  | 'deletionUnconfirmed'
  /** Web build: another tab asked for a deletion, and this one's session has ended: signing in would cancel it. */
  | 'deletionElsewhere'
  /** Web build: the person went on without an answer to the session check. */
  | 'unverified'
  /** Web build: the person went on after the server refused this session (403). */
  | 'refused'
  /** Web build: checked again later, and the browser is still signed in. */
  | 'stillOpen'
  /** Web build: the person ended the browser's session from the signed-out screen. */
  | 'endedHere'
  /** Phones: signed out here, but the server did not confirm it. */
  | 'unconfirmed'
  /** Phones: the stored token could not be deleted. */
  | 'tokenKept'
  | 'tokenKeptUnconfirmed'
  | null;

export interface SessionState {
  status: SessionStatus;
  signOutReason: SignOutReason;
  /** Shown with the reason, for example the date an account deletion takes effect. */
  signOutDetail?: string;
  /** With 'unavailable': the server refused this session (403), so trying again cannot help. */
  refused?: boolean;
  /** Rule 8. `setupUrl`: where to set two-step sign-in up, when a token renewal told. */
  mfaOwed?: { setupUrl: string | null };
}

export interface IssuedTokens {
  access_token: string | null;
  refresh_token: string | null;
  device_id: string;
}

/** One press of Sign in, Verify or Create account. `stale`: somebody pressed again since. */
export interface SignInAttempt {
  /** Web build: aborted by the next press. Phones: never, so that a late session can be ended. */
  readonly signal: AbortSignal;
  readonly stale: boolean;
}

type Listener = (state: SessionState) => void;
type FetchLike = (input: Request) => Promise<Response>;

/** What the server said to a refresh: the session is over, new tokens, or nothing usable. */
type Renewal =
  | { ended: true }
  | { ended: false; accessToken?: string; refreshToken?: string | null; deviceId?: string; setupRequired: boolean; setupUrl: string | null }
  | null;

export class SessionManager {
  readonly mode: 'token' | 'cookie';
  private state: SessionState = { status: 'restoring', signOutReason: null };
  private accessToken: string | null = null;
  private stored: StoredSession | null = null;
  private refreshing: Promise<boolean> | null = null;
  /** The refresh request on the wire. A sign-out waits for it: the refresh token works only once. */
  private renewal: Promise<Renewal> | null = null;
  /** The last sign-in asked for, so the next one waits for it. */
  private signingIn: Promise<void> = Promise.resolve();
  /** The newest press: every older one is stale. */
  private newest: AbortController | null = null;
  /** Bumped on every sign-in and sign-out; a refresh that started before one is discarded. */
  private generation = 0;
  private readonly doubts = new Set<() => void>();
  /** Web build, rule 6: raised by every doubt; `sureNo` is the newest one a check has cleared. */
  private doubtNo = 0;
  private sureNo = 0;
  private check: { done: Promise<void>; end: () => void } | null = null;
  /** Web build: the id of the account this tab shows, sent as `X-Account-Id` (rule 7). Null when not known. */
  account: string | null = null;
  /** The receipt of a deletion request that has had no answer yet. */
  deletionReceipt: string | null = null;
  /** Web build: a write of this tab was refused or stopped over who is signed in (review-6m10 m-3). */
  refusedWrite = false;
  /** Web build: writes still on their way to being sent (review-6w11 m-3). */
  unsent = 0;
  /** Web build: another tab of this browser has a deletion request open (review-6w11 m-2). */
  deletionElsewhere = false;
  /** Web build: the account a signed-out screen's "still signed in" is about, as far as it is known. */
  openAccount: { id: string; name: string | null } | null = null;
  /** "Sign out of this browser" on its way: aborted as soon as somebody may have signed in (review-6w11 m-1). */
  private leaving: AbortController | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly apiUrl: string,
    private readonly baseFetch: FetchLike = (input) => globalThis.fetch(input),
    private readonly store = tokenStore,
    mode: 'token' | 'cookie' = Platform.OS === 'web' ? 'cookie' : 'token',
  ) {
    this.mode = mode;
  }

  getState = (): SessionState => this.state;

  /** Changes on every sign-in and sign-out: an answer asked for under another number is about another session. */
  get epoch(): number {
    return this.generation;
  }

  startLeaving(): AbortController {
    return (this.leaving = new AbortController());
  }

  stopLeaving = (): void => this.leaving?.abort();

  /** Web build: a request was answered 401, or 409 ACCOUNT_CHANGED, while this tab shows someone as signed in. */
  onDoubt = (listener: () => void): (() => void) => {
    this.doubts.add(listener);
    return () => this.doubts.delete(listener);
  };

  /** Web build, rule 6: a check is about to be sent or asked for again. Returns the number its answer may clear. */
  doubtAccount(): number {
    if (!this.check) {
      let end!: () => void;
      this.check = { done: new Promise<void>((resolve) => (end = resolve)), end };
    }
    return ++this.doubtNo;
  }

  get doubtNumber(): number {
    return this.doubtNo;
  }

  /** The check answered "same account" to a request sent at `asked`. A later doubt keeps the account in doubt. */
  confirmAccount(asked: number): void {
    if (asked === this.doubtNo) this.sureNo = asked;
  }

  /** The check run is over, whatever it found: waiting writes look at the result. */
  endCheck(): void {
    this.check?.end();
    this.check = null;
  }

  /** Waits for a running check. False: who is signed in was not confirmed, so nothing may be written. */
  async accountConfirmed(): Promise<boolean> {
    // A write held here is lost if the check finds another account, and the page starts over before it hears of it.
    if (this.check && this.sureNo !== this.doubtNo) this.refusedWrite = true;
    while (this.check && this.sureNo !== this.doubtNo) await this.check.done;
    return this.sureNo === this.doubtNo;
  }

  /**
   * Web build: nobody is watching who is signed in any more. What was asked for and has not been sent is not sent,
   * and no success still on its way arrives (rule 3). Phones: their own token names the account, and a token renewal
   * on its way must not be thrown away (the refresh token works once).
   */
  dropPending(): void {
    if (this.mode !== 'cookie') return;
    this.generation += 1;
    this.endCheck();
  }

  /** Web build: the session check itself. It bypasses `fetch`, so its own 401 starts no further check. */
  whoAmI(signal: AbortSignal): Promise<Response> {
    return this.baseFetch(new Request(`${this.apiUrl}/auth/me`, { headers: { Accept: 'application/json' }, credentials: 'include', signal }));
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Called at app start, behind the splash screen, and again by "Try again".
   * Web build: `signedInWithCookie` throws when the server gave no usable answer. That is not
   * "signed out": the cookie may still open the account.
   */
  async restore(signedInWithCookie: () => Promise<boolean>): Promise<void> {
    if (this.mode === 'cookie') {
      this.setState({ status: 'restoring', signOutReason: null });
      const generation = this.generation;
      let status: SessionStatus;
      let refused = false;
      try {
        status = (await signedInWithCookie()) ? 'signedIn' : 'signedOut';
      } catch (error) {
        status = 'unavailable';
        refused = (error as { status?: number }).status === 403;
      }
      // A sign-in or "Sign in instead" happened meanwhile: this answer is old.
      if (generation === this.generation) this.setState({ status, signOutReason: null, ...(refused ? { refused } : {}) });
      return;
    }

    this.stored = await this.store.load();
    // Optimistic: with a stored refresh token the user is signed in; the first
    // request refreshes the access token (and signs out if that fails).
    this.setState({ status: this.stored ? 'signedIn' : 'signedOut', signOutReason: null });
  }

  /** Taken at the press, before anything is awaited or sent. */
  newAttempt(): SignInAttempt {
    if (this.mode === 'cookie') this.newest?.abort();
    const mine = (this.newest = new AbortController());
    const newest = () => this.newest;
    return {
      signal: mine.signal,
      get stale() {
        return newest() !== mine;
      },
    };
  }

  /** After login, registration or MFA verification. False: an older press on a phone, so nobody was signed in. */
  signIn(tokens: IssuedTokens | null, attempt?: SignInAttempt): Promise<boolean> {
    const turn = this.signingIn.then(() => this.enter(tokens, attempt));
    this.signingIn = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  }

  private async enter(tokens: IssuedTokens | null, attempt?: SignInAttempt): Promise<boolean> {
    // Web: this answer's cookie is in the browser whether or not it is the newest, so it is never turned away.
    const dropped = () => this.mode === 'token' && !!attempt?.stale;
    const drop = () => {
      this.endUnused(tokens);
      return false;
    };
    if (dropped()) return drop();
    // Awaited also on the web: the signed-out state is drawn first, so the earlier screens, with what was typed, go.
    if (this.state.status === 'signedIn') {
      const access = this.accessToken;
      const stored = this.stored;
      const running = this.renewal;
      await this.signOut(null);
      this.end(access, stored, running);
      if (dropped()) return drop();
    }
    this.stopLeaving();
    this.newEpoch();
    this.deletionReceipt = null;
    this.deletionElsewhere = false;
    this.openAccount = null;
    if (this.mode === 'token' && tokens) {
      this.accessToken = tokens.access_token;
      this.stored = tokens.refresh_token ? { refreshToken: tokens.refresh_token, deviceId: tokens.device_id } : null;
      if (this.stored) {
        try {
          await this.store.save(this.stored);
        } catch (error) {
          // The secure storage refused it: nobody is signed in, so nothing keeps the token and its session ends.
          await this.signOut(null);
          this.endUnused(tokens);
          throw error;
        }
        // Pressed again while the token was being written: it does not stay.
        if (dropped()) {
          await this.signOut(null);
          return drop();
        }
      }
    }
    this.setState({ status: 'signedIn', signOutReason: null });
    return true;
  }

  /** Phones: end the session an answer opened that nobody here will use, with that answer's own tokens. */
  endUnused(tokens: { access_token: string | null; refresh_token: string | null } | null | undefined): void {
    this.end(tokens?.access_token ?? null, tokens?.refresh_token ? { refreshToken: tokens.refresh_token, deviceId: '' } : null);
  }

  /** Phones, best effort: nothing waits for it and nothing is said. Web: only the cookie's session can be ended. */
  private end(access: string | null, stored: StoredSession | null, running: Promise<Renewal> | null = null): void {
    if (this.mode !== 'token' || (!access && !stored)) return;
    void this.revoke(access, stored, running, timeoutSignal()).catch(() => false);
  }

  /** Always ends up signed out. Resolves false when the stored token could not be deleted. */
  async signOut(reason: SignOutReason = 'user', detail?: string): Promise<boolean> {
    // Who the screen that follows is about, before the new epoch forgets who this tab showed.
    if (reason === 'unverified' || reason === 'refused') this.openAccount = this.account ? { id: this.account, name: null } : null;
    if (reason === 'stillOpen') detail = this.openAccount?.name ?? undefined;
    this.newEpoch();
    this.accessToken = null;
    this.stored = null;
    let removed = true;
    if (this.mode === 'token') {
      try {
        await this.store.clear();
      } catch {
        removed = false;
      }
    }
    const ended = reason === 'expired' || reason === 'endedHere';
    const warning = !ended ? null : this.deletionReceipt !== null ? 'deletionUnconfirmed' : this.deletionElsewhere ? 'deletionElsewhere' : null;
    this.setState({ status: 'signedOut', signOutReason: warning ?? reason, ...(detail ? { signOutDetail: detail } : {}) });
    return removed;
  }

  /** A new sign-in or sign-out: nothing is in doubt any more, and what waited is stopped by its `epoch`. */
  private newEpoch(): void {
    this.generation += 1;
    this.account = null;
    this.refusedWrite = false;
    this.sureNo = this.doubtNo;
    this.endCheck();
  }

  /**
   * Phones: forget the tokens and show signed out first, then revoke them on the server with the copies
   * held here. Resolves once the server answered, failed or ran out of time; what was not confirmed is
   * said in the signed-out state.
   */
  async signOutAndRevoke(signal: AbortSignal): Promise<void> {
    const access = this.accessToken;
    const stored = this.stored;
    const running = this.renewal;
    const removed = await this.signOut('user');
    const generation = this.generation;
    const confirmed = await this.revoke(access, stored, running, signal).catch(() => false);
    const reason: SignOutReason = !removed ? (confirmed ? 'tokenKept' : 'tokenKeptUnconfirmed') : confirmed ? null : 'unconfirmed';
    // Signed in again meanwhile: the answer is about the earlier session.
    if (reason && generation === this.generation) this.setState({ status: 'signedOut', signOutReason: reason });
  }

  /** True when the server said the session is over. Throws when it gave no answer. */
  private async revoke(access: string | null, stored: StoredSession | null, running: Promise<Renewal> | null, signal: AbortSignal): Promise<boolean> {
    const post = (path: string, token: string | null, body?: object) =>
      this.baseFetch(
        new Request(`${this.apiUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
        }),
      );
    let token = access;
    if (running) {
      // The one-time refresh token is already on its way: sending it again would look like theft to the server.
      const gaveUp = new Promise<null>((resolve) => (signal.aborted ? resolve(null) : signal.addEventListener('abort', () => resolve(null))));
      const renewed = await Promise.race([running, gaveUp]);
      if (renewed?.ended) return true;
      token = renewed?.accessToken ?? access;
    }
    if (token) {
      const { status, ok } = await post('/auth/logout', token);
      if (ok) return true;
      if (status !== 401) return false;
    }
    if (!stored) return true;
    if (running) return false;
    // The access token has run out: one more is needed to end the session.
    const response = await post('/auth/refresh', null, { refresh_token: stored.refreshToken });
    if (response.status === 401 || response.status === 422) return true;
    if (!response.ok) return false;
    const fresh: string | undefined = (await response.json()).data?.tokens?.access_token;
    if (!fresh) return false;
    const ended = await post('/auth/logout', fresh);
    return ended.ok || ended.status === 401;
  }

  /**
   * fetch for the API client: adds the bearer token, and on a 401 refreshes
   * once (shared by all concurrent callers) and retries the request once.
   */
  fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => this.send(input, init, true);

  /** Web build, rule 7: the sign-out that ends whatever session this browser holds names no account. */
  endAnySession = (input: Request): Promise<Response> => this.send(input, undefined, false);

  private send = async (input: RequestInfo | URL, init: RequestInit | undefined, named: boolean): Promise<Response> => {
    const generation = this.generation;
    const response = await this.exchange(input, init, named);
    await this.noteMfa(response, generation);
    return response;
  };

  /** Rule 8. */
  private async noteMfa(response: Response, generation: number): Promise<void> {
    if (response.ok || (await codeOf(response)) !== 'MFA_REQUIRED') return;
    if (generation !== this.generation || this.state.status !== 'signedIn' || this.state.mfaOwed) return;
    this.setState({ ...this.state, mfaOwed: { setupUrl: null } });
  }

  private exchange = async (input: RequestInfo | URL, init: RequestInit | undefined, named: boolean): Promise<Response> => {
    const request = input instanceof Request && !init ? input : new Request(input, init);
    if (this.mode === 'cookie') {
      const generation = this.generation;
      if (named && this.account) request.headers.set('X-Account-Id', this.account);
      const response = await this.baseFetch(request);
      if (response.status === 409 || (response.status === 401 && !isAuthEndpoint(request.url) && !isSignOut(request.url))) await this.doubt(response, request.method, generation);
      return this.ours(response, request.url, generation);
    }

    // Taken before any wait: a request is sent only by the sign-in that made it.
    const generation = this.generation;
    if (!this.accessToken && this.stored) {
      await this.refresh();
      if (generation !== this.generation) throw signInChanged();
    }

    const ownToken = request.headers.has('Authorization');
    const retry = request.clone();
    const sentWith = this.accessToken;
    const response = await this.baseFetch(this.withToken(request));

    // Rule 8: the limited token has run out or was revoked, and nothing can renew it. An answer to an older token says nothing.
    if (response.status === 401 && !this.stored && this.state.mfaOwed && sentWith === this.accessToken && !isAuthEndpoint(request.url) && !isSignOut(request.url)) {
      if ((await codeOf(response)) !== 'MFA_REQUIRED' && generation === this.generation) await this.signOut('expired');
      return response;
    }

    // A request with a token of its own is about that session, not this one: nothing is renewed for it.
    if (response.status !== 401 || !this.stored || isAuthEndpoint(request.url) || ownToken) {
      return this.ours(response, request.url, generation);
    }

    // Someone signed in or out meanwhile: this request is never sent again with their token.
    if (generation !== this.generation || !(await this.refresh()) || generation !== this.generation) return response;
    return this.ours(await this.baseFetch(this.withToken(retry)), request.url, generation);
  };

  /**
   * Rule 3: a late success would be stored as if it were about whoever is signed in now. Asked before the body is
   * read and again after it (HAG-173), so the answer handed on is already here in full.
   */
  private async ours(response: Response, url: string, generation: number): Promise<Response> {
    if (!response.ok || isAuthEndpoint(url) || keepsItsAnswer(url)) return response;
    const still = () => {
      if (generation !== this.generation) throw signInChanged();
    };
    still();
    const body = await response.text();
    still();
    return new Response(body || null, { status: response.status, statusText: response.statusText, headers: response.headers });
  }

  /** Web build, rules 2 to 4 and 7 above. */
  private async doubt(response: Response, method: string, generation: number): Promise<void> {
    // Unreadable: a 401 is still a doubt.
    const code = await codeOf(response);
    // Most 409s are ordinary conflicts.
    if (response.status === 409 && code !== 'ACCOUNT_CHANGED') return;
    if (code === 'STEP_UP_REQUIRED' || generation !== this.generation || this.state.status !== 'signedIn') return;
    if (response.status === 409 && method !== 'GET') this.refusedWrite = true;
    this.doubts.forEach((ask) => ask());
  }

  /**
   * The in-memory access token for the realtime authorizer (native only). Refreshes first when
   * the token is missing. Never stored; null on web (the cookie carries the session there).
   */
  async currentAccessToken(): Promise<string | null> {
    if (this.mode !== 'token') return null;
    if (!this.accessToken && this.stored) {
      await this.refresh();
    }
    // Rule 8: a limited token opens no channel.
    return this.state.mfaOwed ? null : this.accessToken;
  }

  /** Single-flight refresh. Resolves true when a new access token is available. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const current = this.stored;
    if (!current) return false;
    const generation = this.generation;
    // The user signed out or in while this refresh was running: drop its result.
    const superseded = () => generation !== this.generation;

    this.renewal = this.requestTokens(current.refreshToken);
    const renewed = await this.renewal;
    this.renewal = null;
    if (!renewed || superseded()) return false;

    // Rule 8: the server limits this account. It gives no refresh token, and the one just sent is used up.
    if (!renewed.ended && renewed.accessToken && !renewed.refreshToken && renewed.setupRequired) {
      this.accessToken = renewed.accessToken;
      this.stored = null;
      // Not deleted: after a restart the server refuses it and the session ends then. Sign out tries again and says so.
      await this.store.clear().catch(() => undefined);
      if (superseded()) return false;
      this.setState({ status: 'signedIn', signOutReason: null, mfaOwed: { setupUrl: renewed.setupUrl } });
      return true;
    }

    if (renewed.ended || !renewed.accessToken || !renewed.refreshToken) {
      await this.signOut('expired');
      return false;
    }

    this.accessToken = renewed.accessToken;
    this.stored = { refreshToken: renewed.refreshToken, deviceId: renewed.deviceId ?? current.deviceId };
    try {
      await this.store.save(this.stored);
    } catch {
      // The storage refused it: the new token stays in memory and the next renewal saves again. The one there is used
      // up, and sent after a restart the server would take it for theft. Not once somebody else's may be there.
      if (!superseded()) await this.store.clear().catch(() => undefined);
    }
    return !superseded();
  }

  /** Sends the refresh token once. Null: keep the session and try again later. */
  private async requestTokens(refreshToken: string): Promise<Renewal> {
    let response: Response;
    try {
      response = await this.baseFetch(
        new Request(`${this.apiUrl}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken }),
        }),
      );
    } catch {
      // Offline or server unreachable.
      return null;
    }

    // Expired, revoked or reused (401), or a stored token the server cannot accept (422): the session is over.
    if (response.status === 401 || response.status === 422) return { ended: true };
    // Rate limited (429) or a server problem (5xx): the token is still good.
    if (!response.ok) return null;

    try {
      const body: {
        data?: { tokens?: { access_token?: string; refresh_token?: string | null }; device_id?: string; mfa?: { setup_required?: boolean; setup_url?: string | null } };
      } = await response.json();
      const { tokens, device_id: deviceId, mfa } = body.data ?? {};
      return { ended: false, accessToken: tokens?.access_token, refreshToken: tokens?.refresh_token, deviceId, setupRequired: mfa?.setup_required === true, setupUrl: mfa?.setup_url ?? null };
    } catch {
      // Not the API's JSON (e.g. a proxy error page): treat as a temporary failure.
      return null;
    }
  }

  private withToken(request: Request): Request {
    // The limited session of a two-step setup is ended with its own token, also while somebody is signed in.
    if (!this.accessToken || request.headers.has('Authorization')) return request;
    const headers = new Headers(request.headers);
    headers.set('Authorization', `Bearer ${this.accessToken}`);
    return new Request(request, { headers });
  }

  private setState(next: SessionState): void {
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
  }
}

/** The API's error code, or undefined for anything that is not its JSON. The caller can still read the body. */
async function codeOf(response: Response): Promise<unknown> {
  try {
    return ((await response.clone().json()) as { code?: unknown } | null)?.code;
  } catch {
    return undefined;
  }
}

/** A 401, so reads are not retried. */
export function signInChanged(message = 'Who is signed in changed, so this was stopped.'): ApiError {
  return new ApiError(401, { code: 'SIGN_IN_CHANGED', message });
}

/** Nothing of these is stored, and their callers act on them even when another 401 ended the session first. */
function keepsItsAnswer(url: string): boolean {
  return /\/auth\/(logout|account\/deletion-request|account\/deletion-status)$/.test(new URL(url).pathname);
}

/** A 401 to a sign-out means there is nothing left to end; the caller says so itself. */
function isSignOut(url: string): boolean {
  return new URL(url).pathname.endsWith('/auth/logout');
}

/** Requests whose 401 is an answer of their own: no refresh-and-retry, and it does not end the session. */
function isAuthEndpoint(url: string): boolean {
  return /\/auth\/(login|refresh|register|mfa\/verify)$/.test(new URL(url).pathname);
}
