# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and contracts are complete. Phase 2 is in progress: the currency policy is settled (EUR-only, explicit), the D1/Drizzle schema and identity migrations `0001`/`0002` exist locally, the identity query layer and API test harness are in place, Worker binding types are generated, the toolchain and docs were re-verified on Bun 1.4.5 / Node 26.14.0, and the identity model is decided in ADR-0007 with its implementation in ADR-0008 (Supabase Auth as credential verifier, local D1 sessions authoritative). The 2026-12-02 amendments freeze same-site subdomains, 30/90-day sessions, an anonymize-plus-grace lifecycle, 30-day join codes, and email/Google/GitHub providers.

**This session implemented the ADR-0008 Phase 2 API auth layer.** Remaining phase-2 work is client auth, the trip query layer, tRPC endpoints, and mobile wiring. Phase 0 still needs Expo SDK 58/native storage verification, CAPTCHA re-enable, and Google.

## Status

- Completed:
  - Currency policy (ADR-0006): EUR-only, explicit in trip/receipt contracts; `currencyCodeSchema` accepts only `"EUR"`; shared suite had 68 tests before this session.
  - Database: twelve tables in `packages/db/src/schema.ts`; migrations `0000_init`, `0001_identity`, `0002_drop_guests`, and the new `0003_rate_limits` are applied to local D1.
  - Worker types: `apps/api/worker-configuration.d.ts` generated and committed; `env.DB` and `env.RECEIPTS` typed.
  - Identity decision and schema: ADR-0007 / ADR-0008; five identity tables, `trip_members.principal_id`, hashed sessions, guest merges, join-code expiry/rotation fields. `guests` table dropped.
  - API test harness and identity query layer: `@cloudflare/vitest-plugin` with migrations applied to isolated local D1.
  - Supabase Phase 0 (partial): dev project `fairshare-receipts`; `apps/api/.dev.vars` mode `600` with `SUPABASE_URL`, `SUPABASE_JWKS_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WEB_ORIGIN`. Health 200, one ES256 JWKS key, email and GitHub enabled, Google disabled. Anonymous claims verified (`iss`, `aud`, `role`, `is_anonymous`, `sub`, stable `session_id`, 3600s). `updateUser({ email })` preserved `sub`, confirmed the email, and set `is_anonymous=false`; all test users were deleted. CAPTCHA was disabled for the spike and must be re-enabled.
  - **API auth layer (ADR-0008 Phase 2):**
    - `POST /auth/exchange` verifies a Supabase access token once with `jose` against cached JWKS (ES256, issuer, audience `authenticated`, expiry, `role`, required `sub`/`session_id`) and issues a local session. Request requires explicit `transport: "cookie" | "bearer"`. Cookie transport sets the session cookie and omits the raw token; bearer transport returns it.
    - Local sessions: 256-bit opaque token stored as SHA-256 hash; 30-day idle / 90-day absolute; max 10 active per principal; `last_seen_at` touched at most once per 24 hours; rotation on exchange, principal switch, and guest upgrade; rotation clamps to the stored absolute expiry; revoked sessions are never touched or revived.
    - `GET /auth/session` returns principal + expiry. `POST /auth/logout` revokes the resolved session and clears the cookie. All auth responses are `Cache-Control: no-store`.
    - Principals: `auth_identities(provider='supabase', subject=sub)`; anonymous tokens create guests; non-anonymous tokens create accounts or upgrade the matching guest in place (same principal, memberships kept); a guest session signing into a different account is merged (non-conflicting memberships move, conflicts are marked, guest sessions revoked, merge result returned); tombstoned identities and deleted principals return `403`.
    - Cookie transport: `__Host-fairshare_session`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no Domain, `Max-Age` capped at remaining absolute lifetime. A global cookie-origin guard protects every cookie-authenticated mutation; `/auth/exchange` enforces origin itself for cookie transport so bearer exchange still works while a cookie is present.
    - Credentialed CORS is allowlisted from `WEB_ORIGIN`; exposes `Retry-After`. CORS is not authorization.
    - `/auth/exchange` is rate-limited in D1 (30 per 5 minutes per client IP; key is a SHA-256 hash of `CF-Connecting-IP`; `429` + `Retry-After`). Migration `0003` adds the disposable `rate_limits` table; cleanup helper exists but is not scheduled.
    - Shared contracts: `authExchangeInputSchema`, `authExchangeResponseSchema`, `authSessionResponseSchema`, `authMergeResultSchema`, `principalKindSchema`, `authSessionSchema`, plus the API error envelope and stable `apiErrorCodeSchema`.
    - Membership helpers: `requireTripMember` / `requireTripHost` resolve `findTripAccess` and return `404` for non-members (no trip-existence disclosure) and `403` for non-host administration.
    - Error envelope: `{ error: { code, message, retryAfterSeconds? } }` for every non-success response.
  - Tests: shared suite 76 cases in 6 files; API suite 57 cases in 5 files (133 total). New API coverage: JWT acceptance/rejection, exchange transports, cookie attributes, rotation, in-place upgrade, guest merge/conflicts, tombstones, request validation, rate limits, 10-session cap, idle/absolute expiry, touch throttling, logout, CSRF guard, CORS, session DB helpers, and membership authorization.
  - Documentation: ADR-0008 status + implementation notes; architecture snapshot/§2/§3/§6/§7/§8/§9/§10; README status/stack/setup/next-up; `apps/api/README.md` routes/configuration; `.dev.vars.example` comments.
- In progress:
  - None. Next session starts with client auth (ADR-0008 Phase 3). Supabase Phase 0 remaining: Expo SDK 58 flows/native token storage, re-enable CAPTCHA, and add Google.

## Decisions and Constraints

- Money uses branded integer cents; allocation is largest-remainder with deterministic index tie-breaking; split semantics and greedy debt simplification are recorded in ADR-0001 to ADR-0004. Do not change amount semantics without a new ADR.
- **Currency (ADR-0006):** EUR-only MVP. `currencyCodeSchema` accepts only `"EUR"`; the trip and extraction contracts require it. Do not add multi-currency or implicit defaults.
- `simplifyAcrossTrips` stays currency-free until another currency exists; it must then take an explicit currency argument.
- **Identity (ADR-0007):** every participant is a guest or account principal; `trip_members.principal_id` links memberships to principals. Creating an account upgrades the guest principal in place. Sign-in is passwordless only (email magic link, Google, or GitHub; Apple deferred); no passwords and no automatic account linking by email. Sessions are opaque server-side tokens (HttpOnly cookie on web, bearer in native secure storage). Authorization is membership-scoped; join codes grant joining only and must be rate-limited.
- **Auth implementation (ADR-0008):** Supabase Auth verifies credentials; local D1 accounts and hashed sessions remain authoritative. Never accept a Supabase JWT on a domain endpoint — only `/auth/exchange` verifies it. Magic-link tokens are owned by Supabase; do not create `login_tokens`.
- **API auth implementation details:** explicit transport on exchange; `__Host-fairshare_session` cookie; 30/90-day sessions; 24h touch throttle; 10-session cap; global cookie-origin guard; credentialed CORS allowlist; 30 exchanges / 5 minutes per hashed IP; errors use the shared envelope. Supabase access tokens observed in Phase 0 did not expose `email_verified`, so local `accounts.email_verified_at` remains null until a verification source is chosen; email is display/contact only and never an authorization input.
- **MVP identity decisions (2026-12-02):** same-site subdomains (`app.<domain>` / `api.<domain>`); max 10 sessions per principal; account deletion anonymizes with a 30-day grace; guests with no memberships are cleaned after 90 days; join codes six characters, 30-day expiry, host rotation, per-code and per-IP limits. MVP providers are email magic link, Google, and GitHub; Apple deferred.
- **Domain deferred:** choose the registrable domain later; `app.<domain>` and `api.<domain>` are placeholders. Local development uses `localhost` ports (same-site) and a native scheme.
- OCR/LLM output is candidate data only; user review is required before it feeds collaborative allocation.
- **Runtime:** Bun 1.4.5 default; Node 26.14.0 nvm default; Expo 58 requires Node >= 22.13.0. Use the repository scripts; do not invent deployment/verification commands.
- `.agent/HANDOFF.md` is committed at the end of every session; keep it free of secrets, tokens, and receipt data.

## Files

- `apps/api/src/app.ts` — Hono app factory: CORS, DB/auth middleware, cookie-origin guard, auth routes, error envelope.
- `apps/api/src/types.ts` — `AppBindings` (extends `CloudflareBindings` with optional Supabase/`WEB_ORIGIN` values), `AppEnv`, `AuthContext`.
- `apps/api/src/auth/` — `jwt.ts` (jose/JWKS verifier), `tokens.ts` (256-bit token + SHA-256), `session.ts` (issue/resolve, policy), `exchange.ts` (principal resolution, upgrade, merge), `middleware.ts` (DB/auth resolution, global cookie-origin guard, `requireAuthContext`), `cookie.ts`, `origin.ts`, `authorization.ts`, `config.ts`.
- `apps/api/src/http/` — `errors.ts` (`ApiError`), `validation.ts` (Valibot JSON parsing), `rate-limit.ts` (D1 fixed-window limiter, client IP).
- `apps/api/src/routes/auth.ts` — `/auth/exchange`, `/auth/session`, `/auth/logout`.
- `apps/api/src/index.ts` — `export default createApp()`.
- `apps/api/test/` — identity/db query harness plus `auth-jwt.test.ts`, `auth-api.test.ts`, `authorization.test.ts`, `db-auth-queries.test.ts`, `auth-helpers.ts` (ES256 test keys, local JWKS, token signer).
- `packages/shared/src/schemas/auth.ts`, `api.ts`, `auth.test.ts` — shared auth and error contracts.
- `packages/db/src/schema.ts` — now twelve tables including `rate_limits`.
- `packages/db/src/queries/{identity,rate-limit,trips}.ts` — session/account/merge helpers, D1 rate counters, trip-access lookup.
- `packages/db/drizzle/0003_rate_limits.sql` + meta — new migration, applied locally.
- `docs/decisions/0008-supabase-auth-local-sessions.md` — Phase 2 implementation notes.
- `docs/architecture.md`, `README.md`, `apps/api/README.md`, `apps/api/.dev.vars.example` — updated auth status and configuration.
- `apps/api/.dev.vars` — local only, mode `600`, git-ignored; contains the Supabase project URL/JWKS, unused admin key, and `WEB_ORIGIN`.
- `apps/api/worker-configuration.d.ts` — generated; do not hand-edit. `AppBindings` adds the optional auth vars because `.dev.vars` is not part of `wrangler types` output.

## Git State

- Branch `main`, four commits ahead of `origin/main` before the handoff commit; not pushed.
- Session commits: `e2785aa` feat(db) rate limits and auth query helpers, `ada2ec0` feat(shared) auth session and API error contracts, `49c96dd` feat(api) local session auth layer, `77b895d` docs API auth layer.
- Prior base: `99e49e5` handoff commit on top of `d293a9f` docs verified email conversion.
- Working tree: clean except untracked `.dsh/` (local DSH bundles, not project runtime code).
- Do not discard or overwrite uncommitted changes.

## Verification

- `bun run lint` — passed, 107 files checked.
- `bun run typecheck` — passed 4/4 workspaces on Bun 1.4.5 / Node 26.14.0.
- `bun run test` — passed: 76 `bun:test` cases in `packages/shared` (6 files) and 57 Vitest cases in `apps/api` (5 files), 133 total. The API suite runs in the Workers runtime against isolated local D1 with all migrations applied.
- `cd packages/db && bunx drizzle-kit generate --name rate_limits` — generated `0003_rate_limits.sql`; `bunx drizzle-kit check` reports migrations consistent.
- `cd apps/api && bunx wrangler d1 migrations apply fairshare-db --local` — applied `0003` (3 commands). Local D1 probe shows four migrations and the `rate_limits` table.
- `cd apps/api && bunx wrangler deploy --dry-run --outdir .wrangler/dry-run` — bundled successfully (351.39 KiB, gzip 75.34 KiB), confirming `jose` and the shared package bundle for Workers. Wrangler needed `XDG_CONFIG_HOME`/`WRANGLER_LOG_PATH` overrides in this sandbox.
- Local `wrangler dev --local --port 8788` smoke test — `GET /` 200; `GET /auth/session` and invalid-token `POST /auth/exchange` 401 with the error envelope; CORS preflight 204 with the allowlisted origin and credentials; cookie exchange from `https://evil.example` 403; logout without a session 204; unknown route 404. Server stopped afterward.
- Not verified: a real Supabase access token through `/auth/exchange` against the dev project (no live user token was used; tests inject a local JWKS), client flows, native secure storage, remote D1/R2, Wrangler authentication, CAPTCHA, Google, session/rate-limit cleanup jobs, and join-code endpoints.
- Prior-session results still standing: Supabase anonymous claims, stable `sub`/`session_id`, in-place email conversion, Expo startup generating `apps/mobile/expo-env.d.ts`.

## Open Issues / Assumptions

- **Rate-limit identifier privacy.** The D1 limiter stores SHA-256 hashes of client IPs. Hashing is pseudonymization; IPv4 is small enough to enumerate. Add a server-side pepper/HMAC or another abuse-control design before treating stored keys as non-PII.
- **`email_verified` missing from observed Supabase access tokens.** Local `accounts.email_verified_at` stays null until a verification source (for example the Supabase user endpoint or a claim) is chosen. Email is not an authorization input today.
- **Cleanup jobs are not scheduled.** `deleteExpiredSessions`, `deleteRateLimitsBefore`, guest cleanup, and account-deletion hard-delete need a Cron Trigger or explicit job. No Worker scheduled handler exists yet.
- **Concurrent first exchange for a new `sub`.** The unique `(provider, subject)` race is handled by using the winner, but the loser can leave an orphan guest/account principal row. Lifecycle cleanup should cover it.
- **Local `__Host-` cookies.** Browsers generally accept `Secure` cookies on `http://localhost`, but verify the supported web browsers against local Wrangler before relying on cookie auth in development.
- **Mixed cookie + bearer logout.** Logout revokes only the credential that resolved (`bearer` wins over cookie); it clears the cookie but does not revoke a separate cookie session. Clients should use one transport.
- **CORS/origin configuration** is placeholder `WEB_ORIGIN=http://localhost:8081` locally. Production needs the real same-site web origin and the registrable domain decision.
- **Wrangler is not authenticated.** `database_id` remains `00000000-0000-0000-0000-000000000000`; no remote D1/R2 resources or deployments exist. Do not run production migrations or deployments without explicit authorization.
- **Supabase vendor state.** Dev project `fairshare-receipts`; admin secret is in git-ignored `.dev.vars` (mode `600`) and is not used by the auth layer. CAPTCHA is off for Phase 0 and must be re-enabled; Google is not configured; GitHub reported enabled. Free-tier/region/data-processing terms still apply.
- `worker-configuration.d.ts` is generated (~620 KB). `.dev.vars` vars are not part of it, hence `AppBindings` optional fields. Regenerate types after binding changes and keep the Biome exclusion.
- `trip_members.principal_id` / `merged_into_member_id` foreign-key actions are `NO ACTION` in the applied SQLite migration even though the schema declares `restrict` / `set null`; a future table rebuild can align them.
- The schema has no receipt-extraction provenance fields (method, provider, model, confidence), matching ADR-0005's deferral.
- `apps/api/tsconfig.json` does not extend `tsconfig.base.json`; typecheck passes today. Mobile and `packages/db` have no dedicated test runner; new tests belong in the shared `bun:test` suite or the API Vitest suite.
- `.dsh/` is untracked local DSH state; do not add it to the repository.

## Next Steps

1. Add client auth in `apps/mobile`: Supabase anonymous sign-in, Google/GitHub and magic-link flows, `/auth/exchange`, local session storage (HttpOnly cookie on web, secure storage on native), logout, and deep links.
2. Finish the ADR-0008 Phase 0 spike: Expo SDK 58 flows and native token storage, re-enable CAPTCHA, add Google.
3. Build the Drizzle trip/receipt query layer, then the tRPC skeleton behind the existing session middleware and membership helpers; add the first authorized trip/join endpoints (join codes need per-code and per-IP limits).
4. Wire the mobile join-by-code flow to the API and smoke-test Metro bundling of `@fairshare/shared`.
5. Add scheduled cleanup for expired/revoked sessions and old rate-limit windows, then account deletion and guest lifecycle.
6. After explicit authorization: `cd apps/api && bunx wrangler login`, create remote D1 (`fairshare-db`), replace the placeholder `database_id`, regenerate types, apply migrations remotely, and set up R2.
7. Implement OCR → deterministic parser → quality gate → vision-LLM escalation with a labeled receipt corpus and an evaluation harness.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` only if the task touches the app), then this handoff. Inspect `git status`, `git log --oneline -8`, and verify the described state against the repository. Load only the `docs/architecture.md` sections and ADRs relevant to the task; do not preload the whole `docs/` tree. Preserve all existing changes and resume from **Next Steps**. Use Bun 1.4.5 or newer and Node >= 22.13 (nvm default 26.14.0); a fresh checkout needs `bun install` and one `expo start` to generate the gitignored `apps/mobile/expo-env.d.ts`. Currency is EUR-only and explicit (ADR-0006). Identity is ADR-0007/0008: Supabase Auth verifies credentials, but local D1 hashed sessions and membership checks are authoritative; only `/auth/exchange` may accept a Supabase JWT. The API auth layer is implemented (`/auth/exchange`, `/auth/session`, `/auth/logout`, global cookie-origin guard, CORS, D1 rate limits, membership helpers). Identity and rate-limit migrations `0001`–`0003` are applied to local D1. `.dev.vars` is configured (mode `600`) and the Supabase dev project is verified for anonymous claims, stable `sub`/`session_id`, and in-place email conversion. Next is client auth; Phase 0 still needs Expo SDK 58/native storage checks, CAPTCHA re-enable, and Google. Do not push, deploy, or run remote migrations without authorization.
