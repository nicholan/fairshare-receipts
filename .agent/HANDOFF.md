# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and contracts are complete. Phase 2 (database, API, identity) is in progress. This session completed a **security and correctness hardening pass** over the Phase 2 auth layer and the shared domain helpers in response to a code review. Client auth, the trip/receipt query layer, tRPC, and mobile wiring remain.

**Hardening pass status:** committed as `ea50edc`, `ace3328`, and `d6f0fbd`; pushed to `origin/main`; the first GitHub Actions CI run passed on 2026-12-04. A docs-only handoff update is local until pushed.

**Next session starts with client auth (ADR-0008 Phase 3), then the principal-keyed balance/query layer and the first trip endpoints.**

## Status

- Completed this session:
  - **CSRF / origin hardening.** Every mutation carrying `__Host-fairshare_session` now requires an allowlisted `Origin`, including `/auth/exchange` with `transport: "bearer"`; the exchange handler also checks cookie transport before a cookie exists. A cookie session is never used as `currentSession` for bearer transport. Regression tests cover a victim cookie plus an unallowlisted same-site `Origin` and the allowed-origin path.
  - **Exchange body limits.** `/auth/exchange` requires `Content-Type: application/json` and a body of at most 16 KiB; the rate limit runs before parsing. Added shared error codes `payload_too_large` (413) and `unsupported_media_type` (415).
  - **Session rotation fix.** `upsertSession` replaces revoked or absolutely expired rows with a fresh session instead of rotating them into a dead token. The newly issued session id is pinned during the 10-session prune. Logout revokes both a bearer credential and a separately presented cookie session.
  - **Strict amount parser.** `parseAmountToCents` now rejects malformed grouping, multiple decimal groups, 3+ fraction digits, trailing separators, and ambiguous leading-zero groups (`1,234.56.78`, `1.2345`, `0.001`, `1.2.3`, `12.`, `1234.567`), while preserving the documented 3-digit grouping heuristic and valid forms (`1.234,56`, `1,234.56`, `1 234,56`, `1'234.50`, currency markers, signs, parentheses).
  - **Domain hardening.** `splitReceipt` validates tax/tip/service/discount/expected total as non-negative integer cents; debt tie-breaking uses locale-independent codepoint order; join codes default to Web Crypto (`crypto.getRandomValues`) and fail closed rather than using `Math.random`.
  - **JWT claim strictness.** `role` is now a required literal `"authenticated"`; a missing `is_anonymous` claim is treated as a guest. The misconfiguration 500 returns the generic internal-error message.
  - **Rate-limit privacy and cleanup.** Optional `RATE_LIMIT_PEPPER` makes D1 keys HMAC-SHA-256 instead of plain IP digests. The Worker has a scheduled handler and `wrangler.jsonc` declares an hourly Cron Trigger (`17 * * * *`) that deletes expired/revoked sessions and rate-limit windows older than one day.
  - **Identity/merge safety.** Guest merges only move active guest memberships; removed guest rows are ignored, while removed account rows still block a move so a host removal is not silently undone. The principal-vs-member key requirement is documented in `ContributionInput`/`simplifyAcrossTrips`, settlement contracts, ADR-0004, and the architecture open questions. Cross-trip integrity requirements for `item_claims`/`settlements` are recorded in the schema and architecture; they still need query-layer enforcement.
  - **Tooling.** `apps/api/tsconfig.json` now extends the base config with `noUncheckedIndexedAccess`/`isolatedModules`. Added a GitHub Actions CI workflow (lint, generated Expo env types, typecheck, tests, Drizzle check), ignored `.dsh/`, and updated `cross-spawn`/`node-forge` through `bun audit fix`.
  - **Tests.** Shared suite is 88 cases in 6 files; API suite is 67 cases in 7 files (155 total). New coverage: CSRF exchange regression, body limits/content type, post-logout re-exchange, mixed logout, protected-session pruning, strict JWT claims, rate-limit hashing, scheduled cleanup, removed-membership merge behavior, strict parser cases, split extras validation, codepoint tie-break, and secure join codes.
  - **Docs.** Updated README, `apps/api/README.md`, `docs/architecture.md`, ADR-0001, ADR-0003, ADR-0004, and ADR-0008.
- In progress:
  - None. Next session starts with client auth and the query layer.
- Prior work still in place:
  - Currency policy (ADR-0006): EUR-only, explicit.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1.
  - API auth layer: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification, local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, membership helpers.
  - Supabase Phase 0 verified for anonymous claims, stable `sub`/`session_id`, in-place email conversion. CAPTCHA remains disabled and must be re-enabled; Google is not configured.

## Decisions and Constraints

- Money uses branded integer cents; allocations use largest-remainder with deterministic tie-breaking. Do not change amount semantics without a new ADR.
- Currency is EUR-only and explicit. `currencyCodeSchema` accepts only `"EUR"`; do not add implicit defaults.
- Identity is ADR-0007/0008: Supabase verifies credentials; local D1 hashed sessions and membership checks are authoritative. Only `/auth/exchange` may accept a Supabase JWT.
- **Session/CSRF policy (updated):**
  - Any mutation carrying the session cookie requires an allowlisted `Origin`, regardless of declared body transport or whether the cookie currently resolves.
  - A cookie session is not used as `currentSession` for bearer exchange; web clients that want the cookie session must use `transport: "cookie"`.
  - `/auth/exchange` accepts JSON only, is capped at 16 KiB, and is rate-limited before parsing.
  - Revoked or absolutely expired session rows are replaced on re-exchange; the returned token must always resolve. The newly issued session is pinned in the cap.
  - Logout revokes every credential the request actually carries (bearer plus cookie) and clears the cookie.
- JWT verification requires `role = "authenticated"`, `sub`, `session_id`, and pins ES256, issuer, audience, and expiry. A missing `is_anonymous` claim is a guest.
- `RATE_LIMIT_PEPPER` should be set to a long random value in deployed environments; without it, rate-limit identifiers are plain IPv4 SHA-256 digests and remain enumerable.
- `ContributionInput.participantId` is a **stable principal/person id**, never a per-trip `trip_members.id`. The balance layer must map member rows to principals before `simplifyAcrossTrips`.
- Guest merge: active guest memberships move where the account has no row; removed guest rows are ignored; removed account rows count as an existing membership and conflict. Conflicts are marked with `mergedIntoMemberId`; claims and host status are not transferred yet.
- Cross-trip integrity is an API query-layer invariant until the schema is denormalized: an `item_claims` item and member must belong to the same trip; a settlement's members must belong to its `trip_id`.
- `splitReceipt` validates receipt-level extras as non-negative integer cents. All-zero item weights split extras evenly among participants and assign none to the unclaimed bucket (recorded edge-case policy).
- Join codes use Web Crypto by default; injected random sources are test-only. Join endpoints still need per-code/per-IP limits and retry on the unique join-code index.
- `.dev.vars` is git-ignored, mode `600`; `.dev.vars.example` contains placeholders only. Do not commit keys, tokens, receipt data, or production identifiers.
- `.agent/HANDOFF.md` is committed at the end of every session; keep it free of secrets and receipt data.

## Files

- `apps/api/src/auth/middleware.ts` — DB/auth resolution, global cookie-Origin guard (any cookie-bearing mutation), `requireAuthContext`.
- `apps/api/src/routes/auth.ts` — `/auth/exchange` (16 KiB JSON body, rate limit before parse, origin checks, bearer/cookie transport), `/auth/session`, `/auth/logout` (multi-credential revoke).
- `apps/api/src/auth/exchange.ts` — principal resolution, guest upgrade/merge, session issuance/revocation.
- `apps/api/src/auth/session.ts` — issue/resolve, 30/90-day policy, touch throttle, protected prune.
- `apps/api/src/auth/jwt.ts` — jose/JWKS verifier, required role, guest default.
- `apps/api/src/auth/tokens.ts` — opaque token, SHA-256/HMAC helpers.
- `apps/api/src/http/validation.ts` — JSON content-type gate and schema validation.
- `apps/api/src/http/rate-limit.ts` — fixed-window limiter, optional HMAC identifier hashing.
- `apps/api/src/cleanup.ts` — scheduled session/rate-limit cleanup.
- `apps/api/src/index.ts` — Worker `fetch` + `scheduled` exports.
- `apps/api/src/types.ts` — `AppBindings` (including `RATE_LIMIT_PEPPER`) / `AppEnv`.
- `apps/api/src/app.ts` — Hono app factory: CORS, DB/auth middleware, origin guard, routes, error envelope.
- `apps/api/test/` — 7 Vitest files, 67 cases; includes `cleanup.test.ts`, `rate-limit.test.ts`, CSRF/body-limit/session regression tests.
- `packages/shared/src/money.ts` — strict amount parser and cent arithmetic.
- `packages/shared/src/split.ts` — split semantics and receipt-level validation.
- `packages/shared/src/debts.ts` — principal-keyed balances, codepoint tie-breaking, cross-trip aggregation.
- `packages/shared/src/schemas/common.ts` — join codes via Web Crypto.
- `packages/shared/src/schemas/api.ts` — error envelope with `payload_too_large` / `unsupported_media_type`.
- `packages/shared/src/schemas/trip.ts` — trip/claim/settlement contracts; comments clarify display names vs identity and member-vs-principal keys.
- `packages/db/src/queries/identity.ts` — sessions, recovery, session pruning, guest merge (active guest rows only).
- `packages/db/src/schema.ts` — cross-trip integrity comments for claims/settlements.
- `apps/api/tsconfig.json` — extends the strict base config.
- `.github/workflows/ci.yml` — lint, generated Expo env types, typecheck, tests, Drizzle check.
- `README.md`, `apps/api/README.md`, `docs/architecture.md`, `docs/decisions/0001-integer-cents.md`, `0003-receipt-split-semantics.md`, `0004-debt-simplification.md`, `0008-supabase-auth-local-sessions.md` — updated.
- `apps/api/.dev.vars` — local only, mode `600`, git-ignored; may not yet contain `RATE_LIMIT_PEPPER` (optional locally).

## Git State

- Branch `main`; `origin/main` is at `d6f0fbd` (`chore: add CI and record session verification`). The hardening commits `ea50edc` and `ace3328` are its parents.
- The working tree is clean. The only local-ahead commit is a docs-only handoff update; push it when convenient or at the end of the next session.
- GitHub Actions CI passed on 2026-12-04, including lint, generated Expo types, typecheck, tests, and the Drizzle check.
- No deployment, remote D1/R2 resource, or remote migration has been performed. `.dsh/` remains ignored.

## Verification

- `bun run lint` — passed, 107 files checked.
- `bun run typecheck` — passed 4/4 workspaces on Bun 1.4.5 / Node 26.14.0.
- `bun run test` — passed: 88 `bun:test` cases in `packages/shared` (6 files) and 67 Vitest cases in `apps/api` (7 files), 155 total.
- `cd packages/db && bunx drizzle-kit check` — passed (`Everything's fine`).
- `cd apps/api && bunx wrangler deploy --dry-run --outdir .wrangler/dry-run` — bundled successfully (356.80 KiB, gzip 76.82 KiB), confirming the scheduled handler and imports bundle for Workers. Wrangler needed `XDG_CONFIG_HOME`/`XDG_CACHE_HOME`/`WRANGLER_LOG_PATH` overrides in this sandbox.
- `bun audit` — 4 advisories remain (1 high, 3 moderate), all dev/build tooling blocked by dependent ranges: `esbuild` via `@esbuild-kit/core-utils`/drizzle-kit, `minimatch` via `@expo/fingerprint`, and `ws` via miniflare/Expo tooling. `cross-spawn` and `node-forge` were upgraded and their advisories cleared.
- GitHub Actions CI — **passed on 2026-12-04** (user-confirmed; includes the generated Expo env types, typecheck, tests, and Drizzle check).
- Not verified: real Supabase access token through `/auth/exchange` against the dev project, remote D1/R2, Wrangler authentication, Expo/mobile flows, native secure storage, CAPTCHA/Google, join-code endpoints, or guest/account lifecycle cleanup.
- Temporary review probes were removed; no probe files remain.

## Open Issues / Assumptions

- **Client auth is not built.** `apps/mobile` remains Expo Router starter screens; no Supabase client, exchange, secure storage, or API calls.
- **Principal-key mapping is not implemented.** The balance/query layer must aggregate by principal id across trips; `settlementRecordInputSchema` still exposes per-trip member ids. Covered by ADR-0004/architecture, not yet code.
- **Cross-trip claim/settlement integrity is not enforced.** The query layer must validate that an item and member share a trip, and that settlement members belong to `trip_id`. No endpoints exist yet.
- **Guest-merge conflict resolution is incomplete.** Conflicts are marked, but claims and host status are not transferred and no UI/endpoint resolves them. Removed guest rows are ignored; removed account rows block a move by design.
- **Guest/account lifecycle cleanup, account deletion, and join-code attempt limits are not implemented.** Only expired/revoked sessions and old rate-limit windows are scheduled for deletion. A soft-removed member cannot rejoin by inserting a new row because `(trip_id, principal_id)` is unique; join flow must reactivate the existing row.
- **No `email_verified` source.** Supabase access tokens observed in Phase 0 did not expose it; `accounts.email_verified_at` stays null. Email remains display/contact only.
- **`trip_members.principal_id` / `merged_into_member_id` FK actions are `NO ACTION` in the applied SQLite migration** even though the schema declares `restrict` / `set null`; a future table rebuild can align them.
- **Rate-limit pepper must be configured in production.** Without `RATE_LIMIT_PEPPER`, stored identifiers remain plain SHA-256 IPv4 digests. Existing rows are not rehashed and expire via cleanup.
- **Remaining dependency advisories are dev/build-only** and upstream-range-blocked. Do not add broad overrides without testing Expo/Wrangler/Vitest.
- **CI first run is green (2026-12-04).** Keep future changes green; the workflow generates the one-line gitignored `apps/mobile/expo-env.d.ts` before typecheck.
- **Local `__Host-` cookies** are accepted by common browsers on `http://localhost`, but verify the supported web clients against local Wrangler.
- **Remote deployment is not set up.** `database_id` is still `00000000-0000-0000-0000-000000000000`; Wrangler is not authenticated; no remote D1/R2 or migrations.
- **Unused local admin key.** `apps/api/.dev.vars` contains a Supabase service/admin key reserved for future cleanup, but the auth layer does not use it. Remove it locally if not needed.
- **`tripCreateInputSchema` remains pre-identity**: `hostName` is display-only and `participantNames` are invite placeholders; the server must derive the host from the session and attach principals on join.
- **No mobile/db dedicated test runners.** New domain tests belong in `packages/shared`; API tests use Vitest with local D1.
- **OCR/LLM/R2 upload code does not exist.** No file validation, extraction provenance, or provider integration to review yet.

## Next Steps

1. Add client auth in `apps/mobile`: Supabase anonymous sign-in, Google/GitHub and magic-link flows, `/auth/exchange`, local session storage (HttpOnly cookie on web, secure storage on native), logout, and deep links.
2. Finish the ADR-0008 Phase 0 spike: Expo SDK 58 flows and native token storage, re-enable CAPTCHA, add Google.
3. Build the Drizzle trip/receipt query layer, mapping member rows to principal ids for balances; test cross-trip netting with one principal in two trips.
4. Add authorized trip/join endpoints behind the existing session middleware and membership helpers; implement per-code/per-IP join limits and reactivation of soft-removed memberships.
5. Implement query-layer cross-trip validation for claims and settlements, plus the guest-merge conflict resolution UX.
6. Add guest/account lifecycle cleanup, account deletion, and the email verification source.
7. Wire the mobile join-by-code flow and smoke-test Metro bundling of `@fairshare/shared`.
8. After explicit authorization: `cd apps/api && bunx wrangler login`, create remote D1, replace the placeholder `database_id`, regenerate types, apply migrations remotely, set up R2, and configure `RATE_LIMIT_PEPPER` as a Worker secret.
9. Implement OCR → deterministic parser → quality gate → vision-LLM escalation with a labeled receipt corpus and an evaluation harness.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` only if the task touches the app), then this handoff. Inspect `git status`, `git log --oneline -8`, and verify the described state against the repository. Load only the `docs/architecture.md` sections and ADRs relevant to the task; do not preload the whole `docs/` tree. Preserve all existing changes and resume from **Next Steps**. Use Bun 1.4.5 or newer and Node >= 22.13 (nvm default 26.14.0); a fresh checkout needs `bun install` and one `expo start` to generate the gitignored `apps/mobile/expo-env.d.ts`. Currency is EUR-only and explicit (ADR-0006). Identity is ADR-0007/0008: Supabase verifies credentials, but local D1 hashed sessions and membership checks are authoritative; only `/auth/exchange` may accept a Supabase JWT. The security hardening pass is complete: any cookie-bearing mutation requires Origin, `/auth/exchange` is JSON-only and capped at 16 KiB, revoked/expired sessions are replaced on re-exchange, JWT role is required, rate-limit identifiers can be HMAC-peppered, and hourly cleanup is scheduled. Identity/rate-limit migrations `0001`–`0003` are applied to local D1. Next is client auth; Phase 0 still needs Expo SDK 58/native storage checks, CAPTCHA re-enable, and Google. The hardening pass is pushed and CI is green; a docs-only handoff update may be one commit ahead. Do not deploy or run remote migrations without authorization.
