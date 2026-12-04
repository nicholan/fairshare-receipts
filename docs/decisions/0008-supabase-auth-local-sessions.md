# ADR-0008 — Supabase Auth as credential verifier with local D1 sessions

- **Date:** 2026-12-01
- **Status:** Accepted; Phase 0 verified and Phase 2 (API authentication) implemented 2026-12-02. Phase 3 (client authentication) implemented 2026-12-04 and hardened in review the same day; live Supabase/dashboard verification pending. Amended 2026-12-02 (topology, sessions, lifecycle, join codes).

## Context

ADR-0007 decided the identity model: anonymous guest or account principals, optional passwordless accounts (Google / GitHub OAuth and email magic links), local server-side sessions, and membership-scoped authorization. This ADR chooses how those flows are implemented.

Research on 2026-12-01 found:

- Arctic, the obvious OAuth client library, was **deprecated in July 2026**. Hono's OAuth middleware covers Google but not Apple, so it cannot satisfy App Store social login alone.
- Hand-rolling OAuth, Apple's client-secret JWT, magic links, sessions, and rate limiting is security-critical work with no remaining vetted primitive layer.
- **Better Auth** supports D1, Workers, Expo, anonymous users, magic links, and Google / Apple, but its session table stores the session token as-is (no session-level hashing option was found), and its anonymous plugin links by creating a new user. Both conflict with ADR-0007's hashed sessions and in-place upgrade.
- **Supabase Auth** supports anonymous users, identity linking, Google / Apple, email magic links, Expo, and asymmetric JWT signing keys with JWKS. It is a second backend and vendor.
- **Firebase Auth** supports anonymous users and linking, but Expo / React Native integration requires a development build and native configuration. Auth0 and Clerk lack first-class anonymous-to-account linking, so guests would remain our responsibility.

Product requirements remain: anonymous first, optional account, no passwords, usable from a mobile browser, an installed app, and a desktop browser.

## Decision

### 1. Supabase verifies credentials; D1 remains authoritative

- Clients use `@supabase/supabase-js` for anonymous sign-in, social OAuth, and magic links. Supabase issues short-lived access tokens (JWTs) and refresh tokens to the client.
- The API verifies a Supabase access token **once** at `POST /auth/exchange`, maps it to a local principal, and issues an opaque local session token stored as a SHA-256 hash in D1.
- Domain endpoints accept only the local session, never a Supabase JWT. Supabase is a credential verifier, not the authorization authority.

### 2. Principals and account linking

- `auth_identities(provider = 'supabase', subject = <JWT sub>)` maps a Supabase user to a local principal.
- The JWT's `is_anonymous` claim decides guest versus account.
- When a Supabase anonymous user links an email or OAuth identity, the local principal is upgraded **in place** (kind guest → account, create the `accounts` row, keep every membership) **if Supabase keeps the same `sub`**. Confirm this in the Phase 0 spike. If `sub` changes, transfer memberships idempotently and record a follow-up.
- Signing in to an existing account from a guest device follows ADR-0007's merge rule: transfer the guest's memberships only for trips where the account has none, surface conflicts, and never merge silently. The guest session is revoked after merging.

### 3. Local sessions

- Session tokens are 256-bit random values; only their SHA-256 hashes are stored in `sessions`, with `created_at`, `expires_at`, `last_seen_at`, and `revoked_at`.
- Web: `HttpOnly`, `Secure`, `SameSite=Lax` cookie. Native: bearer token in OS secure storage. Both resolve to the same D1 session row.
- Exchange rotates the session; logout revokes it. Expiry and sliding refresh are configuration (ADR-0007).
- Cookie-authenticated mutations require origin / CSRF checks. Bearer tokens are never logged or placed in URLs.

### 4. Supabase token verification

- Verify the JWT with `jose` against the project's JWKS, pinning the accepted algorithm and validating signature, `iss`, `aud`, `exp`, and `sub`. Cache the JWKS.
- Only the project URL / JWKS and the publishable key are needed for verification. The client never receives a secret key. A Supabase secret/admin key is only needed for a server-side anonymous-user cleanup job, if added.
- `/auth/exchange` is rate-limited and rejects expired, malformed, or non-Supabase tokens.

### 5. Magic-link email

- Supabase generates and consumes magic-link tokens; D1 does not store them, so ADR-0007's `login_tokens` table is **not created**.
- Use Supabase's Send Email Hook to call a server-side endpoint that sends through Resend (custom SMTP is the fallback). Templates, sender domain, SPF / DKIM / DMARC, and abuse handling remain our responsibility.

### 6. Guest lifecycle

- The client calls `signInAnonymously()` lazily, before the first trip action, and exchanges the resulting token for a local guest session.
- Clearing browser or app storage loses the Supabase session and the local session, so guest memberships become unreachable; an account is the only cross-device recovery path. The UI must say so.
- Anonymous sign-in is protected by Supabase rate limits and CAPTCHA/Turnstile where practical; `/auth/exchange` has its own rate limit.

### 7. Data model

Implement ADR-0007's logical model in migration `0001`:

- `principals` — `id`, `kind` (`guest` | `account`), `created_at`.
- `accounts` — 1:1 with an account principal: nullable `email`, `email_verified_at`, timestamps.
- `guests` — **dropped 2026-12-02**; `principals.kind` is authoritative and migration `0002` removes the table.
- `auth_identities` — `principal_id`, `provider` (`supabase`), `subject`, nullable email; unique `(provider, subject)`.
- `sessions` — `principal_id`, unique `token_hash`, `created_at`, `expires_at`, `last_seen_at`, `revoked_at`.
- `trip_members` — add `principal_id`.
- **No `login_tokens` table**: Supabase owns magic-link token generation and storage.

There is no production data; the migration can rebuild local-only tables if needed.

### 8. Client flow

1. On first use (or first trip action) the client signs in anonymously with Supabase and calls `/auth/exchange`.
2. For social login or a magic link, Supabase completes the flow and the client calls `/auth/exchange` again; the local principal is found or upgraded.
3. The client stores the local session token in OS secure storage (native) or relies on the HttpOnly cookie (web), and uses only that token for domain API calls.
4. The Supabase SDK refreshes its own tokens in the background. If the local session expires, the client exchanges a fresh Supabase access token for a new local session.
5. Logout revokes the local session and calls Supabase `signOut()`.
6. OAuth uses the system browser / `expo-web-browser`; magic links use universal links or the app scheme. Both must be smoke-tested on Expo SDK 58.

### 9. Configuration and secrets

- Supabase project: enable anonymous sign-ins, Google, GitHub, and email; configure redirect URLs for the web origin and the app scheme; enable CAPTCHA for anonymous sign-in where practical. Sign in with Apple is deferred until App Store distribution.
- Client environment: Supabase project URL and publishable key. API environment: Supabase project URL / JWKS; no secret key is required for verification.
- Secrets live in Wrangler secrets and `.dev.vars`; committed examples contain placeholders only. Never commit provider keys or tokens.
- Before App Store distribution, add and verify Sign in with Apple; Guideline 4.8 may require it when other third-party social logins are offered.

### 10. Authorization

- Our session middleware resolves the local principal; every protected operation checks membership in the specific trip, receipt, item, claim, or settlement. The host flag grants trip administration.
- Join codes grant joining only, are rate-limited, and are not access tokens.
- Supabase roles and row-level security are not used; D1 is reached only through the API, which enforces authorization.

## Consequences

Benefits:

- Anonymous, social, and magic-link flows are provided by a mature service; no custom OAuth / PKCE / Apple-client-secret / magic-link code.
- ADR-0007's hashed local sessions, revocation, and membership authorization remain authoritative; domain data stays in D1.
- Vendor coupling is isolated to `auth_identities(provider = 'supabase')` and the exchange endpoint.

Costs and risks:

- A second backend and vendor: Supabase project, data-processing terms, region, and free-tier limits.
- Two token layers: the client manages Supabase refresh tokens and the local session expiry, and must handle a revoked or expired local session by re-exchanging.
- Supabase anonymous sign-in is rate-limited (30 per hour per IP) and needs CAPTCHA consideration; anonymous users are not cleaned up automatically, so a cleanup job is required.
- Magic-link deliverability depends on the Send Email Hook or custom SMTP plus SPF / DKIM / DMARC.
- Native token storage needs care: the Supabase SDK's default AsyncStorage is not encrypted, and SecureStore has size limits. Evaluate a secure storage adapter.
- Expo SDK 58 compatibility with `@supabase/supabase-js`, OAuth via the system browser, and magic-link deep links must be verified before relying on them.
- Account linking conflicts, account deletion, and guest cleanup need concrete rules and UX.
- Cookie sessions require a same-site origin or a proxy; Safari ITP blocks third-party cookies.
- `/auth/exchange` is security-critical: rate-limit it, validate the JWT fully, and never accept Supabase tokens on domain endpoints.

## Implementation Plan

### Phase 0 — Spike

- Create a development Supabase project; enable anonymous sign-ins, Google, GitHub, and email (Apple deferred).
- Verify that linking an anonymous user to email or OAuth preserves `sub`; capture the exact JWKS URL and JWT claims (`iss`, `aud`, `is_anonymous`).
- Verify `@supabase/supabase-js`, OAuth, and magic links on Expo SDK 58; decide how Supabase tokens are stored on native.

### Phase 1 — Identity migration

- Add `principals`, `accounts`, `auth_identities`, and `sessions`; add `trip_members.principal_id`. The original plan's `guests` table was dropped in migration `0002` (2026-12-02 amendment).
- Generate migration `0001` with drizzle-kit and apply it to local D1.

### Phase 2 — API authentication

**Implemented 2026-12-02** — see the implementation notes below.

- Add the Supabase JWT verifier (`jose` + JWKS), `/auth/exchange`, local session issuance, `/auth/logout`, and session middleware.
- Add membership-authorization helpers and rate limits for exchange and anonymous flows.
- Unit-test JWT validation, session hashing/expiry/revocation, guest upgrade, and merge rules.

### Phase 3 — Client authentication

- Add the Supabase client, lazy anonymous sign-in, exchange, session storage, and auth state to `apps/mobile` (web and native).
- Handle OAuth redirects and magic-link deep links; smoke-test Metro bundling of `@fairshare/shared`.

### Phase 4 — Domain endpoints

- Build the Drizzle query layer and the first authorized trip / receipt endpoints behind the local session middleware.

### Phase 5 — Email

- Implement the Supabase Send Email Hook endpoint that calls Resend; configure templates, sender domain, and DNS.
- Verify magic-link delivery, expiry, single use, and rate limits.

### Phase 6 — Lifecycle

- Add anonymous-user cleanup, local guest/session cleanup, account deletion rules, and the guest-merge UX.

## 2026-12-02 implementation notes — API authentication (Phase 2)

- **Routes.** `POST /auth/exchange` accepts `{ accessToken, transport }`, where `transport` is explicitly `cookie` or `bearer`. It returns principal and session metadata, a raw token only for bearer transport, and an optional merge result. `GET /auth/session` returns the resolved principal and expiry; `POST /auth/logout` revokes the local session and clears the cookie. Every auth response is `Cache-Control: no-store`.
- **Verification.** The verifier uses `jose` against the project JWKS, pins ES256, checks issuer, audience `authenticated`, expiry (30 s tolerance), the `role` claim, and requires `sub` and `session_id`. Failure returns one generic `401`. The JWKS resolver is cached per isolate; only `SUPABASE_URL` / `SUPABASE_JWKS_URL` are needed, never a service key.
- **Principals.** `auth_identities(provider = 'supabase', subject = sub)` maps a Supabase user to one principal. A non-anonymous token upgrades an existing guest in place when `sub` matches. A guest signing in to a different account transfers memberships where the account has none, reports conflicts, and revokes the guest sessions. A tombstoned identity or deleted principal is rejected with `403`.
- **Sessions.** Hashed local sessions follow the amendment: 30-day idle / 90-day absolute, at most 10 active per principal, `last_seen_at` touched at most once per 24 hours, and rotation on exchange and privilege change. A rotated session never extends the stored absolute expiry, and the cookie `Max-Age` is capped at the session's remaining absolute lifetime. A revoked or absolutely expired row is replaced with a fresh session on re-exchange rather than rotated into a dead token; the session just issued is pinned during pruning.
- **Transport and CSRF.** Web uses the `__Host-fairshare_session` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no domain). Any mutation that carries the session cookie — including a bearer-transport `/auth/exchange` request — requires an allowed `Origin`, whether or not the cookie resolves to an active session. The exchange handler also checks cookie transport before a cookie exists, and does not use an ambient cookie as `currentSession` for bearer transport. Credentialed CORS is allowlisted from `WEB_ORIGIN` and exposes `Retry-After`. CORS and the origin check are defense in depth, not authorization.
- **Rate limits.** `/auth/exchange` uses a fixed-window D1 counter (migration `0003` adds `rate_limits`): 30 attempts per five minutes per client IP, keyed by an HMAC-SHA-256 hash when `RATE_LIMIT_PEPPER` is configured (plain SHA-256 otherwise), returning `429` with `Retry-After`. The raw IP is never stored. An hourly Cron Trigger deletes expired/revoked sessions and rate-limit windows older than one day.
- **Email.** The local `accounts.email` is display/contact data, never an authorization input. Supabase access tokens observed in Phase 0 did not expose `email_verified`, so `email_verified_at` stays null until a verification source is chosen. Verified emails may overwrite the stored address; unverified ones do not.
- **Still open.** Client exchange and secure storage (`apps/mobile`), Send Email Hook / SMTP, CAPTCHA re-enable, Google configuration, guest/account lifecycle cleanup, account deletion, and join-code attempt limits.

## 2026-12-03 hardening notes

- `/auth/exchange` now enforces a 16 KiB body limit and requires `application/json` before parsing, and rate-limits before parsing. The shared error envelope gained `payload_too_large` and `unsupported_media_type`.
- The verifier requires `role = "authenticated"` (not merely “not service_role”) and treats a missing `is_anonymous` claim as a guest.
- Any request carrying the session cookie is subject to the Origin guard, including `/auth/exchange` with `transport: "bearer"`; a cookie session is never used as `currentSession` for bearer transport.
- Logout revokes both a bearer credential and a separately presented cookie session. Session pruning pins the newly issued session id.
- `RATE_LIMIT_PEPPER` enables HMAC-hashed rate-limit identifiers. The scheduled handler runs hourly cleanup; guest/account deletion and join-code limits remain future work.
- The parser now rejects malformed grouping and multiple decimal separators; split extras must be non-negative; debt tie-breaking uses locale-independent codepoint order; join codes use Web Crypto by default.

## 2026-12-04 implementation notes — client authentication (Phase 3)

- **SDK and flow.** `apps/mobile` uses `@supabase/supabase-js` 2.120.0 with `flowType: "pkce"`, `persistSession: true`, `autoRefreshToken: true`, and `detectSessionInUrl: false`. The explicit `/auth/callback` route (web and native deep link) or the native browser result exchanges the PKCE authorization code exactly once; the provider deduplicates the code across the route and the native browser return.
- **Callback security.** Only the PKCE `code` is accepted. Supabase `token_hash` links are rejected without calling `verifyOtp`: a token hash is not PKCE-bound, so a link generated for the attacker's account could otherwise make a victim's client sign in as the attacker (login CSRF) and merge the victim's guest memberships into that account. Supporting cross-browser magic links needs an explicit account-confirmation design, not automatic verification.
- **Redirect URLs.** Web and Expo Go use `expo-linking`'s absolute URL. Development and standalone native builds use an explicit hostless `<scheme>://auth/callback` (and `<scheme>://auth/captcha`), avoiding a dev-server host in the redirect and matching the Supabase allowlist. CAPTCHA returns carry a per-attempt nonce that the native control verifies.
- **Native crypto.** React Native has no WebCrypto or `TextEncoder`, and `@supabase/auth-js` falls back to a `plain` PKCE challenge plus a `Math.random` verifier when they are absent. Native installs an `expo-crypto`-backed polyfill for `crypto.getRandomValues`, `crypto.subtle.digest("SHA-256")`, `TextEncoder`, and `btoa` before creating the Supabase client, so the S256 challenge is used. Web uses the browser implementations.
- **Native storage.** The Supabase session is stored with `expo-secure-store` through a chunked adapter: values are split on UTF-8 code-point boundaries into ≤1800-byte entries, written under a new generation id, then committed by a metadata entry so an interrupted write leaves the previous value readable. The local FairShare session token is a separate, short SecureStore value. SecureStore's roughly 2 KiB historical limit is why the adapter chunks instead of storing the session JSON directly.
- **Local session authority.** A Supabase `SIGNED_OUT` event or refresh-token loss does not clear the local D1 session. Only the explicit sign-out flow revokes it. Supabase session loss is recovered by exchanging a fresh Supabase session after a local 401, or ends when the local session expires. This matches ADR-0007 and avoids deleting a still-valid guest session on a device.
- **Web storage and cookies.** Web stores only the Supabase session in guarded `localStorage`; the local FairShare session is the API's `__Host-fairshare_session` HttpOnly cookie and is never readable by page JavaScript. Domain requests use `credentials: "include"` and no Authorization header. `localStorage` is XSS-readable, so the Supabase refresh token on web inherits the app's XSS posture; the local authorization session does not.
- **Exchange contract preserved.** The client sends `application/json` with an explicit `transport`, refuses to build an exchange body above 16 KiB, and uses `cookie` transport with credentialed requests on web or `bearer` transport on native. Native also sends the current local guest token on exchange so the API can merge memberships; that is the local bearer, never the Supabase JWT. Cookie-bearing requests are subject to the unchanged server Origin guard. After a cookie exchange the client confirms `GET /auth/session` before applying state, so a browser that drops the secure/`__Host-` cookie gets a readable HTTPS/cookie error instead of a phantom signed-in UI.
- **No Supabase JWT on domain endpoints.** Only `exchangeSupabaseToken` accepts a Supabase access token. The authorized-fetch wrapper deletes any caller-supplied `Authorization` (and `Cookie`) header before attaching the local bearer on native; web relies on the cookie. A regression test asserts that a valid Supabase access token is rejected as a local session while the exchanged local token is accepted.
- **Bootstrap and refresh.** On launch the client checks `GET /auth/session` first, so a valid cookie/bearer restores the principal even if the Supabase session is absent. If there is no local session it exchanges the current Supabase session; a 401 from a domain request triggers one re-exchange and retry. Revoked/expired local sessions therefore recover without a new sign-in unless the Supabase session is gone too. An auth generation guard prevents stale bootstrap/callback/refresh results from overwriting newer state or a newer token.
- **Guest upgrade and merge.** From a guest, email uses `updateUser({ email })` and OAuth uses `linkIdentity()` so a successful confirmation/link keeps the Supabase `sub` and upgrades the principal in place. Signing in to an existing account uses the normal `signInWithOtp`/`signInWithOAuth` flow; the API merges memberships only where the account has none and returns conflict ids, which the client surfaces without resolving them yet. Manual linking is required for the OAuth link path; the email `updateUser` path does not need it.
- **CAPTCHA.** The public Turnstile site key is `EXPO_PUBLIC_TURNSTILE_SITE_KEY`; tokens are held in memory for one attempt. Web renders Turnstile inline. Native opens the web `/auth/captcha` page in the system browser (no WebView dependency), which redirects to the app's exact CAPTCHA route with a one-time token and a per-attempt nonce. The Supabase CAPTCHA secret stays in the dashboard. Re-enabling CAPTCHA is still a dashboard action; see `docs/auth-setup.md`.
- **Google.** The client supports `signInWithOAuth({ provider: "google" })` and the guest `linkIdentity` path. Configuring the Google client ID/secret in Supabase and the mobile redirect URLs remains a dashboard action; Google was reported disabled during the 2026-12-02 Phase 0 snapshot.
- **Logout.** The client revokes the local session first (cookie or bearer), clears the SecureStore entry, then calls Supabase `signOut({ scope: "local" })` so other devices keep their sessions. The Supabase local session is removed even if that last network call fails.
- **Verification performed.** Web, iOS, and Android `expo export` bundles succeeded with the workspace shared package, Supabase React Native entry, and platform-specific storage/CAPTCHA modules. `bun run lint`, `bun run typecheck`, the shared/API suites, and the new mobile `bun:test` suite pass (22 cases). CI also bundles the web client. `expo-doctor` reports pre-existing SDK patch drift and the repository's TypeScript 7 vs Expo's expected TypeScript 6, plus Bun duplicate-install warnings; no dependency was upgraded for this pass. Live anonymous/magic-link/OAuth/CAPTCHA flows and native secure-storage behavior still require the development project's publishable key and a device smoke test.

## Alternatives Considered

- **Better Auth on D1:** all required flows with one backend and no vendor, but session tokens are stored as-is (no session-level hashing option found), anonymous linking creates a new user, and it adds a large framework with `nodejs_compat`. Rejected for now; retained as the fallback if a second vendor is unacceptable.
- **Firebase Auth:** anonymous auth and `linkWithCredential` work, but Expo / React Native requires a development build and native configuration, and it adds a Google dependency.
- **Auth0 / Clerk:** social login and magic links work, but neither provides a first-class anonymous-to-account upgrade; guests would remain local, adding a vendor without removing the guest model.
- **Hand-rolled OAuth:** Arctic is deprecated (July 2026) and Hono's OAuth middleware lacks Apple; the remaining code is security-critical and unjustified.
- **Accept Supabase JWTs directly on every request:** simpler, but makes Supabase the session authority, removes local hashing and revocation, and couples every request to JWKS. Rejected.

## Open Questions

Items marked **Resolved 2026-12-02** are settled by the amendment below; the rest remain open.

- Does anonymous-to-account linking preserve `sub`? **Resolved 2026-12-02:** verified with `updateUser({ email })`; the update response and user endpoint retained the original `sub`, and the confirmed user became non-anonymous. Keep the membership-transfer fallback only for a future provider change.
- Native Supabase token storage: **Resolved 2026-12-04** — chunked `expo-secure-store` with generation metadata; the local bearer token is a separate SecureStore value (see Phase 3 notes).
- Send Email Hook to Resend versus custom SMTP; Postmark as an alternative.
- **Resolved 2026-12-02:** local session durations, sliding refresh, and rotation cadence — see the amendment.
- Guest merge UX, account deletion, and orphaned Supabase anonymous-user cleanup.
- Supabase local development (Docker stack) versus a hosted development project.
- **Resolved 2026-12-02:** web / API origin topology and cookie scope — see the amendment.
- CAPTCHA and rate-limit configuration for anonymous sign-in and exchange. **Partially resolved 2026-12-04:** exchange rate limits are implemented; the client CAPTCHA flow is implemented, but re-enabling CAPTCHA in Supabase and setting the Turnstile keys remain dashboard actions.

## 2026-12-02 amendment — MVP implementation decisions

These decisions apply to the migration and implementation. Supabase anonymous sign-in remains the MVP path; the local-first guest alternative is not adopted.

- **Topology and cookie.** Web and API are same-site subdomains (`app.<domain>` and `api.<domain>`). The local session cookie is `__Host-fairshare_session` with `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, and a `Max-Age` matching the 90-day absolute lifetime; the 30-day idle window is enforced server-side. Cross-site hosting is not supported. The registrable domain is deferred; `app.<domain>` and `api.<domain>` are placeholders, and origins, redirect URLs, and cookie settings stay in configuration.
- **Sessions.** 30-day idle / 90-day absolute, at most 10 active sessions per principal, rotation on exchange and privilege change, `last_seen_at` updated at most once per 24 hours, and scheduled cleanup of expired and revoked rows. Store the Supabase `session_id` claim for exchange idempotency if Phase 0 confirms it is stable across refresh; otherwise use a client-generated device id and cap sessions.
- **Lifecycle.** Account deletion revokes every local session, deletes the Supabase auth user via the admin API, tombstones the identity for 30 days, deletes the account email, anonymizes the trip member display name, and retains pseudonymous claims and settlements with a documented retention basis. A principal without financial references is hard-deleted after the 30-day grace period. Guests with no memberships are cleaned up after 90 days of inactivity; guests with financial history are never deleted. Settlement member foreign keys must not cascade.
- **Join codes.** Six characters from the unambiguous alphabet, 30-day expiry, host rotation, a global per-code failure limit, and a per-IP attempt limit. Codes stay plaintext for re-display in the MVP.
- **Providers.** MVP sign-in is email magic link, Google, and GitHub; Sign in with Apple is deferred until App Store distribution.
- **Migration.** Identity tables and the `trip_members.principal_id` link are added in migration `0001`, including a backfill for existing local rows. The redundant `guests` table is dropped in migration `0002`; `principals.kind` is authoritative.

## Related

- ADR-0007 — identity model implemented here; `login_tokens` is intentionally not created
- ADR-0003 — receipt split semantics protected by membership authorization
- ADR-0004 — settlements recorded against trip members
- ADR-0005 — extracted candidates require review by an identified member
