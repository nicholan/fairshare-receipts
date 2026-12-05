# Client authentication setup (ADR-0008 Phase 3)

This page is the operational checklist for the Supabase and Cloudflare settings
the client expects. The source of truth for the client behavior is
`apps/mobile/src/auth/`; the server contract is in `apps/api/src/routes/auth.ts`.

Dashboard changes need project and provider credentials, so they are the last
manual step. Code and local checks do not require the Supabase secret key.

## Client environment

Copy `apps/mobile/.env.example` to `apps/mobile/.env` (git-ignored) and fill in:

| Variable                               | Required           | Purpose                                                                                                                                                       |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`                  | yes                | Hono API origin, for example `http://localhost:8787`.                                                                                                         |
| `EXPO_PUBLIC_SUPABASE_URL`             | yes                | Supabase project origin.                                                                                                                                      |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes                | Publishable key (`sb_publishable_...`). The legacy `EXPO_PUBLIC_SUPABASE_ANON_KEY` is accepted as a fallback.                                                 |
| `EXPO_PUBLIC_TURNSTILE_SITE_KEY`       | when CAPTCHA is on | Public Cloudflare Turnstile site key.                                                                                                                         |
| `EXPO_PUBLIC_AUTH_WEB_URL`             | native CAPTCHA     | Reachable web origin that serves `/auth/captcha`, for example `http://localhost:8081` or `https://app.example.com`. A physical device cannot use `localhost`. |

`EXPO_PUBLIC_` values are embedded in the app bundle. Never put a Supabase
`service_role`/secret key, a Turnstile secret, or an OAuth client secret in the
mobile environment.

The API's `WEB_ORIGIN` must include the web app origin (for example
`http://localhost:8081`) for credentialed CORS and the cookie-origin check.

## Supabase URL configuration

Project Settings → Authentication → URL Configuration:

- **Site URL:** the production web origin, or `http://localhost:8081` in local
  development.
- **Additional Redirect URLs:** add every URL below that applies:
  - `http://localhost:8081/auth/callback`
  - `https://app.example.com/auth/callback` (production web)
  - `mobile://auth/callback` (development build and standalone app)
  - `exp://**` and `exps://**` (Expo Go development only; the deep link is not
    stable for published updates, so use a development build for real testing)

The app uses PKCE. Magic-link templates must keep `{{ .ConfirmationURL }}` (or
use `{{ .RedirectTo }}` in a custom template) so the callback receives a `code`.
The client exchanges that code at `/auth/callback`. Do **not** configure a
template that sends only `{{ .TokenHash }}`: `token_hash` is not PKCE-bound, so
an attacker who owns an account could send a victim a token-hash link and make
their client sign in as the attacker (and transfer the victim's guest
memberships). The client now rejects token-hash callbacks rather than
auto-verifying them. A cross-browser magic-link design that asks the user to
confirm the target account is future work.

## Providers

1. **Anonymous sign-ins:** enable them. The client calls
   `signInAnonymously()` lazily from “Continue as guest”.
2. **Manual linking:** enable it for the guest OAuth link path. A guest
   upgrading with an email uses `updateUser({ email })` and does not require
   manual linking; a guest linking Google/GitHub uses `linkIdentity()`. If
   manual linking is disabled, the client reports the configuration error and
   the user can use the existing-account sign-in mode instead (memberships are
   then merged by the API). The in-place link also requires that the provider
   identity does not already belong to another Supabase user. A Google account
   that was already used to sign in will return `identity_already_exists`; use
   **Existing account** sign-in for that account, which merges the guest's
   memberships, or test the in-place link with a different provider account.
3. **Email:** enable email sign-in and magic links. The default
   `{{ .ConfirmationURL }}` works with the client callback. Custom SMTP and the
   Send Email Hook remain Phase 5 work; Supabase's default mailer is enough for
   local testing.
4. **GitHub:** already enabled in the development project. Its Supabase
   callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`.
5. **Google (web sign-in verified 2026-12-05):**
   - Create a Google Cloud OAuth **Web application** client. Add
     `https://<project-ref>.supabase.co/auth/v1/callback` as an authorized
     redirect URI and the web app origin as an authorized JavaScript origin.
   - For installed builds, also create the iOS and Android client IDs
     (Android needs the SHA-1 fingerprints for each signing key) and register
     all client IDs in Supabase, web client ID first.
   - In Supabase → Authentication → Providers → Google, enable the provider
     and paste the client ID(s) and secret.
   - The client already calls `signInWithOAuth({ provider: "google" })` and
     `linkIdentity` for the upgrade path.
   - The development project's Google provider is enabled; web sign-in and
     guest→account merge were manually verified on 2026-12-05. Native Google
     client IDs and redirect URLs are still pending.

A Google client secret belongs only in the Supabase dashboard, never in the
mobile environment or the repository.

## CAPTCHA (Cloudflare Turnstile)

1. Create a Turnstile widget at Cloudflare with the web app hostname(s),
   including `localhost` for local development.
2. In Supabase → Authentication → Bot and Abuse Protection, enable CAPTCHA,
   choose Turnstile, and paste the **secret** key.
3. Set `EXPO_PUBLIC_TURNSTILE_SITE_KEY` to the public site key and restart the
   bundler (it is inlined).
4. Web renders the widget inline. Native opens
   `EXPO_PUBLIC_AUTH_WEB_URL/auth/captcha` in the system browser; that page
   renders the same widget and redirects to the app's exact CAPTCHA route
   (`mobile://auth/captcha`, or the Expo Go `exp(s)://.../--/auth/captcha`
   form) with a one-time token and a per-attempt nonce. The native device must
   be able to reach the web URL. The CAPTCHA page is not a Supabase redirect
   target and needs no Supabase allowlist entry.
5. Set `EXPO_PUBLIC_AUTH_WEB_URL` for native builds. Leave the site key empty
   only while CAPTCHA is disabled; otherwise Supabase rejects anonymous and
   magic-link requests with `captcha_failed`.

CAPTCHA tokens are held in memory for one attempt and are never logged or
stored. The site key is public; the secret exists only in Supabase.

## Phase 0 verification record (2026-12-04)

- **SDK 58 compatibility:** `@supabase/supabase-js` 2.120.0, `expo-secure-store` 58.0.3, and
  `expo-crypto` 58.0.9 are installed at SDK-compatible versions.
  `expo export` succeeded for web, iOS, and Android, confirming Metro
  resolution of the workspace `@fairshare/shared` package, Supabase's
  React Native entry, and the platform-specific storage/CAPTCHA files.
- **Native PKCE crypto:** React Native does not expose WebCrypto, so native
  installs a small `expo-crypto`-backed polyfill for `crypto.getRandomValues`,
  `crypto.subtle.digest("SHA-256")`, `TextEncoder`, and `btoa`. Without it,
  `@supabase/auth-js` silently falls back to a `plain` PKCE challenge and a
  non-cryptographic verifier. Web uses the browser APIs directly.
- **Native token storage:** the Supabase session is chunked into SecureStore
  values of at most 1800 UTF-8 bytes and committed with a generation marker;
  the local FairShare bearer token is one short SecureStore value. Both native
  exports bundle the SecureStore adapter. Web stores only the Supabase session
  in `localStorage` (XSS can read it); the local session stays in the HttpOnly
  cookie and is not readable by page JavaScript.
- **URL setup:** `https://<project-ref>.supabase.co/auth/v1` is the issuer and
  `/auth/v1/.well-known/jwks.json` the JWKS source already used by the API.
- **Cookie confirmation:** on web, `/auth/exchange` is followed by
  `GET /auth/session`; a missing `__Host-fairshare_session` cookie (for example
  an HTTP LAN origin or blocked secure cookies) now fails with a readable
  message instead of showing a signed-in UI that cannot call the API.
- **Local session authority:** a Supabase session loss or `SIGNED_OUT` event no
  longer clears the local D1 session; only explicit sign-out revokes it.
- **Verified on web 2026-12-05:** anonymous sign-in → `/auth/exchange`, Google
  OAuth, guest→account merge, sign-out/re-login, trip creation, host invite, and
  cross-browser join.
- **Live flow checks still need a device:** magic-link retry, native browser
  return, and CAPTCHA.
- **Dashboard actions still pending:** re-enable CAPTCHA and add the native
  redirect URLs. These require Supabase/Cloudflare credentials and cannot be
  performed from the repository.

## Expected client flow

1. On launch, the client checks the local session (`GET /auth/session`). A
   valid cookie/bearer restores the principal without a Supabase round trip.
2. Otherwise it exchanges an existing Supabase session, or shows the sign-in
   screen. “Continue as guest” calls `signInAnonymously()` and exchanges.
3. Domain calls use only the local session, with one re-exchange on a 401.
4. A guest can upgrade in place (email confirmation or OAuth link) or sign in
   to an existing account; the API moves memberships only where the account has
   none and reports conflicts.
5. Sign out revokes the local session and clears the Supabase session for this
   device only.
