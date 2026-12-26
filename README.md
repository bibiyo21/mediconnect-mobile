# mediconnect-mobile

Expo / React Native app for MediConnect patients (iOS, Android, and a web build). The doctor experience joins it in later phases.

Specification and architecture: [mediconnect-docs](https://github.com/bibiyo21/mediconnect-docs) (`CLAUDE.md`, `docs/architecture.md` §5 and §7, `docs/development-roadmap.md`, `docs/app-store-readiness.md`).

**Status:** Phase 1 patient shell. It has sign-in, registration with a one-time code, home, account and signed-in devices. Every screen calls only endpoints that exist in the backend contract. Features from later phases show as "Coming soon" cards.

## Stack

| Concern | Choice |
|---|---|
| Framework | Expo SDK 58, React Native 0.88, React 19, TypeScript (strict) |
| Navigation | Expo Router (`src/app`), with `Stack.Protected` guards for signed-in and signed-out routes |
| Server state | TanStack Query (offline-aware through `expo-network` and `onlineManager`) |
| Forms | React Hook Form + Zod (the rules mirror the backend's Form Requests) |
| API | `@mediconnect/api-client` from `mediconnect-shared` (generated from the backend OpenAPI contract) |
| Secure storage | `expo-secure-store` (Keychain / Keystore) |
| Error reporting | `@sentry/react-native`, JavaScript only, off without a DSN |
| Tests | Jest (`jest-expo`) + React Native Testing Library |
| Build | EAS Build / Submit (`eas.json`) |

## Getting started

Prerequisites: Node 22+, pnpm 12, and the sibling checkouts `../shared` and `../backend` (the local API runs from `mediconnect-infrastructure`).

```bash
cd ../shared && pnpm install && pnpm build    # the app links @mediconnect/api-client (link: dependency) and uses its dist/
cd ../mobile && pnpm install
pnpm web                                      # web build on http://localhost:8081
pnpm start                                    # Metro for a development build or Expo Go
```

The web build signs in with Sanctum cookie sessions and CSRF (D-04). The backend allows `localhost:8081` in `CORS_ALLOWED_ORIGINS` and `SANCTUM_STATEFUL_DOMAINS` by default.

In local development, one-time codes are queued. Run a worker, or drain the queue once with `docker compose exec -T api php artisan queue:work --stop-when-empty`, then read the code in Mailpit (http://localhost:8025).

### Scripts

| Script | What it does |
|---|---|
| `pnpm start` / `ios` / `android` / `web` | Expo dev server |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | `expo lint` (ESLint 9 flat config) |
| `pnpm test` | Jest |
| `pnpm export:ios` / `export:android` | Production JavaScript bundles in `dist/` (this checks that Metro can bundle the app; it does not build a native binary) |
| `pnpm e2e` | Playwright + axe on the web build, three viewports, API mocked (`e2e/helpers.ts`); `pnpm e2e:shots` captures screenshots |
| `pnpm e2e:wip` | Progress screenshots (all `e2e/wip-shots*.spec.ts`, skipped otherwise; made-up data only) into `../docs/wip-screenshots/`; `WIP_PHASE` picks the folder of `wip-shots.spec.ts` |

CI (`.github/workflows/ci.yml`) runs all of the above on every push and pull request, with `mediconnect-shared` checked out next to this repo.

**Recorded shared commit.** `./shared-commit` holds the `mediconnect-shared` commit this app was built and tested with. `pnpm typecheck`, `export:ios` and `export:android` stop if `../shared` is at another commit or has uncommitted changes under `packages/` (`scripts/check-shared.mjs`); CI checks out that commit. Raise it only after the app is built and tested with the new one: `git -C ../shared rev-parse HEAD > shared-commit`. The check does not tell whether `dist/` is current: run `pnpm -C ../shared build` after moving.

**Made-up API answers in tests** name their type from the contract (`testing/contract.ts`): `ok<Data<'/auth/me'>>(…)` in browser tests, `answered<Data<…>>(…)` in Jest. A renamed, missing or extra field fails `pnpm typecheck`. Error answers are not typed.

### Environment

Only public values go in `EXPO_PUBLIC_*`. They are compiled into the bundle and anyone can read them. No secrets belong in this app.

| Variable | Default | Purpose |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | `http://localhost:8000/api/v1` | API base URL; set per EAS profile |
| `EXPO_PUBLIC_PRIVACY_NOTICE_VERSION` | `draft-2026-11` | Privacy Notice version shown and accepted at registration |
| `EXPO_PUBLIC_SENTRY_DSN` | empty (off) | Error reporting; see "Error reporting (Sentry)" |
| `EXPO_PUBLIC_TERMS_VERSION` | `draft-2026-11` | Terms of Use version shown and accepted at registration |
| `APP_VARIANT` | `development` | `development` / `preview` / `production`; sets the bundle ID suffix and app name (`app.config.ts`) |

## Error reporting (Sentry)

Off unless `EXPO_PUBLIC_SENTRY_DSN` is set when the app is built. Without it no Sentry code or snippet is in the web, iOS or Android bundle (`metro.config.js` adds its steps only with a DSN) and nothing is sent. Code: `src/lib/errorReporting/`.

- **Sent:** the kind of error (from a fixed list, else `Error`), where it happened (script file name, function, line, column; no function names if the message was changed after the error was made), how it was caught, time, level, `APP_VARIANT`, app version, platform and SDK version. The server also sees the connection's IP address; the SDK asks it not to store one.
- **One accepted gap (verify-phone20 V-3):** if an error's message is later cut to its own first line, a later line of the old message that looks like a stack line can still put a word in the report, as a function or file name. It takes a message with such a line and code that shortens it.
- **Not sent:** error messages, user, account, request or page address, breadcrumbs (none are kept), device or app context, variables, source lines, attachments, screenshots, replay, traces, sessions. An event is rebuilt from the list above in `scrub.ts`, in `beforeSend` and again on every envelope at the transport, which also stops what skips `beforeSend` (feedback, sessions, the SDK's own failures). Add a field there only with a case in `__tests__/envelope.test.ts`.
- **Native SDK off** (`enableNative: false`) and not linked (`expo.autolinking.exclude` in `package.json`): no native crash reports. It sends without passing `beforeSend` and cannot be checked without a native build. To use it later, remove the exclusion.
- **Licences:** the SDK is MIT. Its command-line tool, `@sentry/cli`, is FSL-1.1 (source-available, not open source). It is a build tool and is not shipped in the app.
- **Size with a DSN:** about +1.5 MB on the phone bundle and +1.4 MB (320 kB gzip) on web. Replay and feedback code is left out by `metro.config.js`.
- **Tests:** `pnpm jest errorReporting` (real SDK, transport that sends nothing; `UNSCRUBBED=1` shows the cases fail on SDK defaults). `e2e/error-reporting.spec.ts` checks the web build and is skipped by default. To run it, with the made-up DSN, start the server in one terminal and the test in another:
  ```bash
  EXPO_PUBLIC_SENTRY_DSN=https://public@sentry.invalid/1 pnpm exec expo start --web --port 8081 --clear
  SENTRY_E2E=1 pnpm exec playwright test e2e/error-reporting.spec.ts
  ```

## Session design (D-04)

- **Native (iOS/Android):**
  - The refresh token (30-day, rotating) is stored in SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so it stays out of backups and device transfers.
  - The 15-minute access token lives only in memory.
  - On a cold start, the stored refresh token restores the session behind the splash screen. The first request then refreshes the access token.
- **The most recent press wins.** Every press of Sign in, Verify or Create account takes a new attempt (`session.newAttempt`), and an older one ends without a word, whatever its answer. The web build aborts the older request, so its cookie does not arrive. A phone lets the answer in, stores nothing of it and ends the session it opened on the server with that answer's own token.
- **One sign-in at a time, never on top of another.** `session.signIn` is the only way in (password, two-step code, registration). It takes sign-ins one after the other and first signs out whoever is signed in: cache, screens, picked files and waiting writes go. A phone then ends the replaced session on the server. Endings are best effort and nothing waits for them: without a network the session stays in "Signed-in devices".
- **Web, what an abort cannot undo.** If the older answer is already here in full, the browser holds its cookie, so it goes in like any sign-in and the earlier person is cleared. If only its headers arrived, the next successful sign-in replaces the cookie; if that one fails, the browser keeps the older session while the app shows signed out, until the next sign-in or reload.
- **An answer is checked twice.** A success that was asked for under an earlier sign-in is thrown away, also when the account changes while its body is still arriving.
- **Refresh is single-flight.** Every refresh token works once, and the server treats reuse as theft. So when several requests get a 401 at the same time, they all wait for one refresh, then each retries once (`src/lib/session.ts`).
- **Refresh failure:**
  - Only a rejection ends the session: a 401 (expired, revoked or reused token) or a 422 (a stored token the server can't accept). The token is cleared and the user is signed out with the reason `expired`. The welcome screen then shows "Your session ended". A 200 without a refresh token ends it the same way, unless it says `mfa.setup_required` (see MFA below).
  - A rate limit (429), a server error (5xx), a response that isn't the API's JSON, or no connection keeps the session and the stored token. The next request tries again.
  - A refresh that finishes after the user signed out (or in again) is discarded and never written back to SecureStore.
- **Auth endpoints never retry:** a 401 from login, register, refresh or MFA verify does not trigger refresh-and-retry.
- **Web build:** the Sanctum session cookie (HttpOnly) plus `X-XSRF-TOKEN`. Nothing is written to `localStorage` or `sessionStorage`.
- **Web sign-out** needs the server's answer (success or 401): the cookie is HttpOnly. Without one (10-second limit) the person is told it is not confirmed and can retry. Phones delete their tokens and show signed out first, then tell the server; an unconfirmed logout, or a stored token that could not be deleted, is said on the signed-out screen. A sign-out waits for a running token renewal, so the one-time refresh token is never sent twice.
- **Web: a 401 on any request is a doubt, not a verdict.** The tab is covered and asks `GET /auth/me`; only that answer (or `MFA_REQUIRED`) ends the session. The rules are the numbered list at the top of `src/lib/session.ts`; change them there, with a case in `src/features/session/__tests__/doubt.test.tsx`. No screen signs out on a 401 itself. A browser test must mock every endpoint it reaches: a real server on the machine would answer 401.
- **Web tab shown again:** the session is checked. A 401 signs out; a different account reloads the page; a 403 covers it and says the account cannot be used. A window that is focused asks too. A check without an answer covers the tab, and after more than 15 minutes hidden it is covered while it asks (the page stays loaded behind, so a form survives). Only the newest check's answer counts.
- **Web session check:** only a 401 from `/auth/me` means signed out. A 429, 5xx, no network or no answer within 10 seconds shows "We could not check your sign-in" with "Try again" and "Sign in instead". After "Sign in instead" both signed-out screens keep the warning and offer "Sign out of this browser"; the check runs again when the tab is shown. A 403 offers the same button.
- **Other tabs (web):** over `BroadcastChannel`, a sign-out clears the other tabs at once. A session that ran out or a new sign-in makes each signed-in tab cover itself and ask who is signed in; without an answer it stays covered, with "Try again". A browser without `BroadcastChannel` covers a tab shown again until the server answers.
- **No write under doubt (web):** rule 6 in `src/lib/session.ts`. A save waits for the running check and is stopped unless the account was confirmed. A sign-in on another site address sends no message, so the server stops that case (next line).
- **Account guard (web):** rule 7 in `src/lib/session.ts`. Every request from the app's client carries `X-Account-Id`, `GET /auth/me` and sign-out included. Two requests name no account: the session check itself, and "Sign out of this browser", which ends whatever session the browser holds and does not wait for a confirmed account. On 409 `ACCOUNT_CHANGED` nothing was saved; the tab covers itself, asks who is signed in, and starts over if it is someone else. If a write was refused or stopped that way, the new page says once that the last action was not carried out (a flag in session storage, no name or id). Phones send no header: their own token names the account.
- **Lost answers:** a password change claims neither outcome and empties the form. An account deletion is asked about with its receipt (`POST /auth/account/deletion-status`), so nobody has to sign in to look, which would cancel it. The session module keeps an unanswered receipt in memory until an answer, the next sign-in or a reload; if the session ends first, it asks once and shows a warning instead of "please sign in again".
- **Lost answer on a queue action:** the board is read again, at once and again before the same button is pressed. If the thing acted on has moved, the old key is dropped and the doctor is told (`src/features/walkins/doubt.ts`).
- **Idempotency-Keys:** phones have no Web Crypto, so `src/lib/api.ts` gives the shared client `uuid.v4()` from `expo`. Never `Math.random`.
- **Sign-out** (by the user or on expiry) clears the React Query cache, so no account data outlives the session.
- **In-memory only:** registration drafts, verification tokens and MFA challenge ids are held in memory (`RegistrationDraft` context). They are never put in route params, which would show in web URLs, and never persisted.
- **MFA:** an account that must still set up MFA (a privileged role) is not signed in. The app ends the limited session the server opened, says so if that is not confirmed, and has no MFA setup flow. On a phone, a token renewal limits a new clinic manager (200, `mfa.setup_required`, no refresh token): the app keeps the limited access token in memory, deletes the stored refresh token and shows the two-step notice with Sign out in place of every signed-in screen. The limited token cannot be renewed: when it runs out, or after a restart, the app is signed out; after setting two-step sign-in up the person signs out and in again. On the web `/auth/me` has the same check, so a limited session is ended; a session already signed in in full is limited at its next request, unless it gave the code itself (rule 8 in `src/lib/session.ts`).

## Routes

```
src/app/
  _layout.tsx                 providers, splash, Stack.Protected guards
  (auth)/index.tsx            welcome
  (auth)/sign-in.tsx          sign in (email or PH mobile + password)
  (auth)/mfa.tsx              second factor (authenticator code), when the account has MFA
  (auth)/register/contact.tsx step 1: email or mobile → POST /auth/otp (REGISTER)
  (auth)/register/verify.tsx  step 2: 6-digit code → POST /auth/otp/verify
  (auth)/register/details.tsx step 3: name, birth date, password, consent → POST /auth/register
  (auth)/reset-password/index.tsx  reset step 1: email or mobile → POST /auth/forgot-password
  (auth)/reset-password/new.tsx    reset step 2: code + new password → POST /auth/otp/verify, POST /auth/reset-password
  (app)/(tabs)/index.tsx      home shell (emergency notice, upcoming features)
  (app)/(tabs)/account.tsx    account summary (GET /auth/me), sign out (POST /auth/logout)
  (app)/hmo-cards/index.tsx   saved HMO cards, own and dependents', masked (GET/DELETE /patients/me/hmo-memberships)
  (app)/hmo-cards/new.tsx     add a card: listed HMO (GET /search/hmos, /hmos/{id}/plans) or "not listed" (POST /hmos/match, then /hmos/submissions)
  (app)/hmo-cards/[id].tsx    edit a card; only changed fields are sent (PATCH). The route holds the card id only
  (app)/notifications.tsx     the user's inbox: newest first, "Show more", unread count, mark one or all read, open the visit, walk-in place or clinic day; home's badge reads GET /notifications/unread-count (GET /notifications, POST /notifications/{id}/read, /read-all up to the newest notice on screen)
  (app)/clinic-invitations.tsx  invitations to a clinic's team, for patients and doctors, also from the clinics.member_invited notice: clinic, location, role in plain words, end date; accept, or decline after a second press (GET /me/clinic-invitations, POST …/{id}/accept|decline). A phone of a manager without two-step sign-in is limited at its next token renewal; the signed-in layout then says to set it up in the clinic console
  (app)/change-password.tsx   signed-in change of password (POST /auth/change-password); other devices are signed out
  (app)/devices.tsx           signed-in devices (GET /auth/devices, DELETE /auth/devices/{id})
  (app)/directory/book/[doctorId].tsx  book an in-person visit: time, patient, hold with countdown (POST /availability/holds), self-pay or HMO card, confirm (POST /appointments). With the clinic's booking terms (GET /availability/holds/{id}/terms) it shows the server's fees, rules and the ways to pay, and sends accepted_terms and payment_choice; a 404 there means booking as before, any other failure is an error with a retry
  (app)/search.tsx            find a doctor (GET /search/doctors); open times today, tomorrow or on a chosen date up to 30 days ahead
  (app)/doctor/appointments.tsx  the doctor's own appointments, a week at a time, and above them the bookings that wait for an answer: approve, or decline after a second press, only when the single read's allowed_actions offers it (GET /appointments?as=doctor[&status=PENDING_CONFIRMATION], POST …/{id}/approve|decline). "Visit options" on a row reads that visit; "Cancel visit" with a reason only when allowed_actions has cancel (POST …/{id}/cancel), never for a waiting request or the doctor's own visit as a patient (`features/appointments/DoctorCancel.tsx`)
  (app)/appointments/index.tsx  my visits, own and dependents': upcoming and past, cursor paged (GET /appointments)
  (app)/payments/return.tsx     where the provider sends the payer back (server's APP return address): claims nothing, leads back to the visit
  (app)/appointments/[id].tsx   one visit: status, payer, arriving (the reference to show at the desk; staff check the patient in, there is no self check-in), cancel with the server's refund preview, move (hold, then confirm), answer a proposed time, HMO coverage and consent to pay, and paying a self-pay visit (GET/POST payment, below; GET /appointments/{id}, POST …/cancel, …/reschedule, …/reschedule-proposals/{id}/accept|decline, /availability/holds, POST /hmos/coverage-checks/{id}/self-pay-consent). Deep link mediconnect://appointments/{id}, kept in memory through sign-in
  (app)/directory/walkin/[serviceId].tsx  join a walk-in queue (GET /walk-ins/join-preview, POST /walk-ins), with a saved HMO card or the typed name; closed, full and not-allowed answers are screens
  (app)/doctor/documents.tsx  the doctor's licence documents: what a submit needs, the list with expiry, security check, review and the reviewer's note, add a PDF, JPEG or PNG up to 10 MB (phones also from the photo library, converted to JPEG), remove, open a clean one, submit for review (GET/POST/DELETE /doctors/me/credentials, GET …/{id}/download-url, POST /doctors/me/submit-for-review). Open to changes while REGISTERED or REJECTED; add only while DOCUMENTS_SUBMITTED; read only after. No Idempotency-Key on these: an upload with no answer is given up after 2 minutes; after a lost answer the list or profile is read before anything is sent again. Results are spoken on iPhone; advice on a bad or tenth document follows what the profile state allows; the doctor home links here in every state. Picked copies are deleted after upload, on leaving and at sign-out; after a close or crash, at the next start, including the file picker's copy on iPhone (the `-Inbox` folders in the app's own `tmp`). `features/credentials/files.ts`
  (app)/doctor/earnings.tsx   the doctor's own money, read only: ready to be paid, money not ready yet, money held for open refunds, masked payout account, payouts with "Show more" (GET /doctors/me/earnings, /doctors/me/payouts)
  (app)/doctor/hmos.tsx       the doctor's own online HMO acceptance: rows with their review status, send one for review, end one (GET/POST/DELETE /doctors/{id}/accepted-hmos)
  (app)/walkin/[id].tsx       the patient's own place: number, place in line, estimate range, "It's your turn", cancel (GET /walk-ins/{id}, POST /walk-ins/{id}/cancel)
```

Realtime (`RealtimeProvider`): every signed-in user gets the user channel (`presence-user.{userId}`, hints `NotificationCreated` and `WalkInEntryUpdated`); a doctor with a profile also gets `presence-doctor.{id}`. "Live" needs only the channels that user can have. A patient's walk-in entry is refetched on every hint (no version check: an entry can move to another queue), on focus and on reconnect, and polled every 30 s while not live. The join preview refreshes every 60 s, live or not, and stops after a 422. Alerts may not arrive while the app is closed; the screens say so.

A moved visit stays confirmed, and HMO never blocks a move. A read that a write waits on calls the API directly (not React Query `refetch()`, which pauses offline and would send the write on reconnect). A visit in view is shown again after sign-in if the stored session had expired. An HMO the register does not list stays visible with a warning and cannot be used to book (`hmo_not_on_register`). An unanswered cancel, move or answer is read back from the visit and can be resent with the same key.

Visits refetch on any notification hint, reconnect, foreground and screen focus. The notification list and the unread count on home refetch on the same triggers. Nothing of them is stored on the device.

**Polling.** Intervals run only for the screen being shown (`useScreenInterval`) and, on a phone, only with the app in front (`lib/appFocus.ts`). Re-reading when the app returns belongs to `RealtimeProvider` alone, plus the two payment screens for the payment; the query library's own re-read on focus is off on phones. A screen that polls re-reads when it is shown again (`useRefetchOnFocus`).

**Mark as read** (one or all) is shown before the server answers (`features/notifications/useMarkRead.ts`): a refusal or a lost answer puts back what that press changed and says so, and the list is read again once no mark is on its way.

Push: `features/notifications/push.ts` registers a token from a `PushTokenSource` after sign-in. There is no native push module yet, so the source has no token and nothing is sent.

Booking: writes carry an Idempotency-Key, kept while an answer is unknown; an HMO visit is confirmed at once with coverage pending; a priced self-pay visit ends on "Payment needed". That screen reads the visit (`GET /appointments/{id}`) before it offers "Pay": the button shows only where the server allows `pay`, else the server's reason; while the read loads, fails or is offline the booking stays shown, with a retry and "View this visit". An unanswered booking asks before the patient leaves; leaving releases the hold first (the server refuses that once it was booked) and never books just to find out; the booking screen lists upcoming visits with the same doctor (GET /appointments), so nothing is stored on the device.

Paying (self-pay only, fake gateway only until a provider is chosen, D-05): the visit shows the amount, the time left and the method choice. `POST /payments` starts it (Idempotency-Key, kept while the answer is unknown); the provider page opens in the in-app browser (`expo-web-browser`, https only). The state is read from `GET /appointments/{id}/payment` on return, foreground, request and while open (every 12 s, 50 reads per payment, failed ones included; "Check payment status" starts the count again). To change the method the payer cancels the open payment (`POST /payments/{id}/cancel`, second press to confirm; cancelled only when the server says so) and chooses again. A payment under review offers no new payment, and nothing invites another booking; "Book another time" on an ended request waits until the payment has been read. The start sends `client` (APP or WEB); the server picks the return address. APP returns to `mediconnect://payments/return`, which shows a page that reads nothing and leads back. The time left uses the server's `Date` header where it can be read (not the web build across origins). Nothing about a payment is stored on the device and no card data passes through the app. An HMO visit the patient agreed to pay is settled at the clinic.

Writes: React Query mutations use `networkMode: 'always'`, so a write pressed offline fails at once and is never sent on reconnect.

A page opened directly (refresh, deep link) has no back button, so its header shows a "Home" link (`components/HomeHeaderLink.tsx`).

Shared UI (`src/components/ui`) covers Screen, Button, LinkButton, TextField (with Show/Hide for passwords), Checkbox, Card, Notice, StateView (loading, empty, error), ResendCodeButton (60 s countdown between requests; the server allows 5 codes per address every 15 minutes) and OfflineBanner. Tokens come from `@mediconnect/design-system` (`docs/design-system.md`), light and dark. Fields carry labels, errors are announced, and buttons expose disabled and busy states.

## Backend dependencies and deferred items

| Item | Status |
|---|---|
| Profile editing, dependents (`/patients/me`, `/patients/me/dependents`) | Phase 2. The account screen shows the summary from `/auth/me`. |
| Password reset | Built in increment 10 (two screens). A reset signs out every device. |
| Account deletion (App Store guideline 5.1.1(v)) | No endpoint yet; Phase 2. Required before any store submission. |
| Legal document versions | Read from config (`EXPO_PUBLIC_*`); there is no public endpoint for current versions. The final documents await legal review. |
| Doctor earnings and payouts | Read only. A doctor cannot set the payout account or request a payout: the backend has no doctor route for either. |
| Verify a secondary email or mobile | Needs a profile-update endpoint to add one (Phase 2). The primary contact is verified at registration. |

## EAS profiles (`eas.json`)

| Profile | Use | API URL |
|---|---|---|
| `development` | Development client, internal distribution | local |
| `preview` | Internal testers (ad hoc / TestFlight) | placeholder `*.example.invalid`, to be set when the environment exists |
| `production` | Store build, remote build numbers with `autoIncrement` | placeholder, to be set when the environment exists |

The bundle identifier `ph.mediconnect.app` is a proposal (**D-34**, pending). Apple and EAS credentials live in EAS and CI secrets, never in this repo. Nothing has been submitted to Apple. See `docs/app-store-readiness.md`.

## Known limitations

- **Simulator and device testing:** not done. The development machine has no Xcode or Android SDK. What was verified: typecheck, lint, unit and component tests, Playwright + axe, `expo export` and `expo prebuild` for iOS and Android, and the web build end to end against the local API (registration, sign-in, password reset).
- **pnpm build scripts:** `@parcel/watcher` is explicitly denied in `pnpm-workspace.yaml` (`allowBuilds`). It ships prebuilt binaries; without that entry a fresh install fails on pnpm 12.
- **Android permissions:** template permissions the app does not use (overlay, external storage) are blocked in `app.config.ts`. Verified with `expo prebuild` in a scratch copy.
- **Dependency audit:** `pnpm audit` on 2026-12-25 lists advisories in build and test tooling only, none shipped in the app. The worst is `cross-spawn` (one critical, two high; command injection on Windows only), through React Native's developer tools. The others are in `parse5`, `glob`, `minimatch`, `terser` and `node-forge`. See `docs/security.md`.
- **expo-doctor:** reports five Expo packages a patch or minor version behind. Newer versions are held back by the 7-day release-age policy; update with `npx expo install --check` once they qualify.
- **ESLint:** pinned to 9, because `eslint-plugin-react` (from `eslint-config-expo`) breaks on ESLint 10.
- **Error reporting:** JavaScript errors only (no native crashes, traces or breadcrumbs), and off: see "Error reporting".
- **Icons and splash:** tab icons are text glyphs, and the icon and splash are Expo placeholders until final artwork exists.
