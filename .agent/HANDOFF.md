# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and Phase 2 API/identity remain in
place, and the trip shell now includes join-by-code. This session implemented
the join-code policy, host-only code display/rotation, redemption with
reactivation, rate limiting, and the mobile join/invite flows.

The next development step is receipt payment shares, self-service item claims,
and moderation. ADR-0012 is **Proposed** and must be reviewed/accepted before
any schema, API, or UI code. Do not add balance endpoints or infer `paidCents`
before the policy is accepted.

## Status

- Completed this session:
  - **Join policy (ADR-0011).** Codes expire after 30 days from creation or
    rotation, are host-only, can be rotated, and are protected by 20 attempts
    per IP per 10 minutes plus 100 attempts per submitted code per 10 minutes.
    Invalid, expired, locked, and per-code-limited attempts share one generic
    invalid-code response. Removed members reactivate their existing membership.
  - **Shared contracts.** Added `tripJoinCodeResponseSchema`, a normalized strict
    `tripJoinInputSchema` (trim + uppercase, unambiguous alphabet), exported
    `JOIN_CODE_REGEX`, and corrected the alphabet comment to exclude 0/O and 1/I
    (L remains in the 32-character alphabet for unbiased modulo generation).
  - **DB helpers.** Added `findTripByJoinCode`, `findTripMemberByPrincipal`,
    `addTripMember`, `reactivateTripMember`, and `updateTripJoinCode`.
    `createTripWithHost` now stores a 30-day `joinCodeExpiresAt`. No migration
    was needed.
  - **tRPC procedures.** Added `trip.join`, host-only `trip.getJoinCode`, and
    host-only `trip.rotateJoinCode`. Join rate limits return `TOO_MANY_REQUESTS`
    with `retryAfterSeconds`; invalid codes return `NOT_FOUND` with generic copy.
    The error formatter now carries retry metadata in `data.apiError`.
  - **API services.** Join checks the IP limit, the per-code limit, code
    existence/expiry/lock, then returns the existing active detail, reactivates
    a removed row, or inserts a non-host membership. `trip.getJoinCode` returns
    `not_found` to non-members and `forbidden` to active non-hosts. Rotation
    resets the code, expiry, failure count, and lock. The mount supplies the
    trusted client IP and `RATE_LIMIT_PEPPER` to the service.
  - **Mobile.** Added the join-by-code screen and trips-list Join action.
    Hosts see an Invite card with the code, expiry, Share, and a confirmed New
    code action. Non-hosts never request the code. Join errors use
    join-specific copy for the generic `not_found`.
  - **Tests and docs.** Added 3 shared schema tests, 5 tRPC contract tests, 7
    API tests, and 3 mobile tests. Updated architecture, README, subproject
    READMEs, ADR index, ADR-0011, AGENTS context loading, and this handoff.
  - **Manual web smoke test (2026-12-05).** Verified anonymous trip creation,
    trip listing, guest→Google account merge, sign-out cache clearing,
    re-login, host member/invite/expiry/share/new-code UI, and a second browser
    joining by code with the host shown correctly.
  - **Payer/claims plan (ADR-0012, Proposed).** Recorded the proposed payment
    share model (1..N rows, no single/multi receipt type), self-service claim and
    unclaim for one's own items, host moderation, and optional receipt-creator
    moderation controlled by a host-only trip setting. No code or migration was
    added; the open questions remain part of the ADR.
- In progress:
  - ADR-0012 is proposed for review; no payer/claim/moderation code or migration
    has been written.
- Prior work still in place:
  - Auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification,
    local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, hourly
    cleanup. Do not regress ADR-0008.
  - Pure `packages/trpc` contract, `/trpc` mount, trip create/list/get, mobile
    trip list/create/detail, TanStack Query cache clearing.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1 only.
  - Merge-aware principal attribution, chunked reads, claim/settlement
    integrity checks.
  - Currency EUR-only (ADR-0006); extraction contract only; no OCR/LLM.

## Decisions and Constraints

- **Join code lifetime and exposure.** A code is valid for 30 days from creation
  or rotation. Only the host can fetch or rotate it; `trip.get`, `trip.list`,
  `trip.create`, and `trip.join` never include it. Null `joinCodeExpiresAt`
  (legacy rows) is invalid; rotate to issue a new code (ADR-0011).
- **Rotation.** `trip.rotateJoinCode` generates a new code, resets expiry to 30
  days, clears `join_code_failed_attempts`/`join_code_locked_until`, and
  invalidates the old code immediately. There is no grace period.
- **One invalid-code response.** Nonexistent, expired, locked, and per-code
  limited attempts all map to the same `not_found` domain result. Do not add
  distinct expired/invalid/rate-limited responses for unauthenticated code
  guessing.
- **Rate limits.** Per-IP 20/10 minutes returns `rate_limited` with retry
  metadata. Per-code 100/10 minutes returns the generic invalid-code result; it
  is attempt-based because a failed lookup cannot identify a trip row. The
  `trips.join_code_failed_attempts`/`join_code_locked_until` columns are honored
  when set but are not written by this flow.
- **Reactivation.** Join looks up the caller's own `(trip_id, principal_id)` row.
  An active row is idempotent; a removed row is reactivated, updates its display
  name, and preserves `is_host`. A new membership is non-host. A merged guest's
  removed/conflict row is not rewritten; a new account row may coexist with that
  history until conflict resolution (ADR-0011).
- **Code input.** The server strips whitespace and uppercases before validating
  the six-character alphabet. The mobile input filters to the alphabet as the
  user types. Do not reject a lowercase pasted code.
- **Security.** Treat the code as a capability. Never log it, put it in a URL,
  or return it to non-hosts. `/trpc` responses remain `Cache-Control: no-store`.
- **No migration.** The schema already had join-code expiry/failure/lock columns.
  Do not add a migration for this policy.
- **No payer attribution.** `receipts` still has no payer column; do not infer
  `paidCents` from the uploader, client, or total. Record an ADR before balance
  endpoints.
- **No receipt/claim/settlement writes.** The integrity checks remain read-only.
  Claims must require a confirmed receipt; removed/merged-member policy remains
  endpoint work.
- **No new dependencies.** The join flow reuses Hono, Drizzle, Valibot, tRPC,
  TanStack Query, and the existing D1 limiter. No EAS, deployment, or remote
  migrations.

## Files

- `docs/decisions/0011-join-code-policy.md` — join policy and trade-offs.
- `docs/decisions/0012-payer-shares-and-claim-moderation.md` — Proposed payment-share, self-service claim, and moderation policy.
- `packages/shared/src/schemas/common.ts` — `JOIN_CODE_REGEX`, alphabet comment.
- `packages/shared/src/schemas/trip.ts` — normalized join input and host code
  response schema.
- `packages/shared/src/schemas/schemas.test.ts` — join contract tests.
- `packages/db/src/queries/trips.ts` — join lookup/add/reactivate/rotate helpers
  and create-time expiry.
- `packages/trpc/src/context.ts` — join and join-code service ports/results.
- `packages/trpc/src/routers/trips.ts` — join/getJoinCode/rotate procedures.
- `packages/trpc/src/errors.ts`, `packages/trpc/src/trpc.ts` — retry metadata.
- `packages/trpc/src/router.test.ts` — join mapping, forbidden, retry tests.
- `apps/api/src/trpc/services.ts` — rate limits, redemption, reactivation,
  rotation, host-only code.
- `apps/api/src/trpc/mount.ts` — client IP/pepper in service options.
- `apps/api/src/http/rate-limit.ts` — join IP/code limit configs.
- `apps/api/test/trips-trpc.test.ts` — join/rotation/reactivation/rate-limit
  integration tests.
- `apps/mobile/src/app/trip/join.tsx` — join-by-code screen.
- `apps/mobile/src/app/trip/[tripId].tsx` — host invite card, share, rotate.
- `apps/mobile/src/app/(tabs)/trips.tsx` — Join/New actions.
- `apps/mobile/src/app/_layout.tsx` — join route.
- `apps/mobile/src/trips/join-code.ts` + test — input normalization.
- `apps/mobile/src/trpc/errors.ts` + test — join-specific error copy.
- `docs/architecture.md`, `README.md`, `apps/api/README.md`,
  `apps/mobile/README.md`, `AGENTS.md` — status, counts, policy, next steps.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `cb0995f`.
- Existing commits: `178e55d` (trip tRPC slice), `cb0995f` (trip docs).
- This session's feature commit: `b2f4e87` — `feat: add join-code redemption and host invite flow`.
- The final docs/handoff commit contains ADR-0011/ADR-0012, architecture, AGENTS,
  READMEs, the manual-smoke update, the email-invitation future feature, and
  this handoff. The working tree is clean after that commit; local `main` is
  five commits ahead of `origin/main`.
- No remote push, production migration, or deployment was performed.
- `.dsh/` remains ignored. `.expo/` is generated and ignored.

## Verification

- `bun run lint` — passed, 179 files checked (Biome).
- `bun run typecheck` — passed 5/5 workspaces (shared, db, trpc, api, mobile).
- `bun run test` — passed 259 tests:
  - 103 `bun:test` cases in `packages/shared` (6 files)
  - 15 `bun:test` cases in `packages/trpc` (2 files)
  - 99 Vitest cases in `apps/api` (9 files, including 16 trip tRPC cases)
  - 42 `bun:test` cases in `apps/mobile` (10 files)
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/fairshare-web-export` — passed; the export includes `/trip/join`, `/trip/new`, and `/trip/[tripId]`.
- `cd packages/db && bunx drizzle-kit check` — passed; no schema change.
- `git diff --check` — passed before the commit.
- This ADR update is docs-only; `bun run lint` passed (178 files). No code changed,
  so the latest full typecheck/test/export results above remain the reference.
- Manual web smoke test (2026-12-05) — passed:
  - anonymous trip creation and Trips listing;
  - guest→Google account merge, sign-out clearing the query list, re-login
    restoring the trips;
  - host trip detail with member list, invite code, expiry, Share, and New code;
  - a second guest browser joining by code, with the host displayed correctly.
- Not run: Android build, native-device flows (SecureStore/bearer/native browser
  return), magic-link retry, CAPTCHA, remote migrations, or deployment. API tests
  use local D1 through `@cloudflare/vitest-plugin`; no remote database was touched.

## Open Issues / Assumptions

- **Per-code limit can deny legitimate joins.** A targeted attack can consume
  the 100-attempt window for a known code and make it return invalid for up to
  ten minutes. The host must rotate after the window. The per-IP limit is the
  main rate control.
- **Merged guest history is not rewritten.** Joining as an account with only a
  removed/merged guest history creates a new account membership. The guest row
  remains, and same-item duplicate claims are still part of conflict resolution.
- **Trip lock columns are mostly reserved.** `join_code_failed_attempts` and
  `join_code_locked_until` are honored but not incremented by this flow. A
  future host lock or failure-policy change can use them.
- **Legacy null expiry.** Trips created before this session have
  `joinCodeExpiresAt = null` and cannot be joined. Their host sees the code with
  an "expired/rotate" message and can rotate it.
- **No payer/receipt/claim/balance path.** Receipt entry/review, payment shares,
  item claims, settlement writes, and balances are not built. ADR-0012 proposes
  the payment/claim model but is not accepted; the integrity checks remain
  read-only.
- **ADR-0012 open questions.** Who may edit payment shares; receipt confirmation
  order; unclaimed-item handling; moderation audit/hard vs soft delete; receipt
  total changes after payment shares; creator edit authority; multiple hosts;
  removed/merged creator fallback; and settlement interaction. Resolve these
  before implementation.
- **Native/device and remaining auth flows are unverified.** The web smoke test
  covered guest, Google OAuth/merge, cookie sessions, sign-out/re-login, host
  invite, and cross-browser join. Native SecureStore/bearer, native browser
  return, magic-link retry, CAPTCHA, and other hosting topologies remain to be
  tested on a device.
- **Future feature, not the next step: email invitations with account-aware
  notifications.** Recorded in `docs/architecture.md` §10. It needs a targeted
  invitation table with hashed tokens, a verified-email lookup policy, an email
  provider, push device tokens/credentials, universal links, and scanner-safe
  acceptance. Email is a delivery channel, not an authorization key; prefer
  email-only invitations before push/deep links.
- **No trip-creation rate limit.** Creation is bounded by the `/trpc` body cap
  and the authenticated session.
- **No packages/db runner.** Query behavior is covered through API Vitest.
- **Remote deployment.** `database_id` is a placeholder; Wrangler is not
  authenticated; no remote D1/R2 migration or deployment.
- **Pre-existing tooling notes.** `expo lint` is unusable under TypeScript 7;
  use root Biome. Expo SDK patch drift and Bun duplicate-package warnings are
  pre-existing.

## Next Steps

1. Review and accept or revise ADR-0012; resolve the open questions (payment
   editing, confirmation order, unclaimed items, audit, total changes, creator
   authority, multiple hosts, removed/merged creator, settlement interaction).
2. Implement the accepted payment-share and self-service claim model:
   migration, shared contracts, queries, tRPC procedures, API authorization,
   trip moderation setting, receipt creator field, and tests. Keep balances out
   until the payer model is stable.
3. Add settlement writes and balance endpoints on top of
   `checkItemClaimIntegrity` / `checkSettlementIntegrity` and principal-keyed
   mapping.
4. Implement OCR → parser → quality gate → vision-LLM escalation and the
   labeled-corpus evaluation harness.
5. Add account deletion, guest/account lifecycle cleanup, and guest-merge
   conflict-resolution UX, including same-item duplicate claims.
6. After explicit authorization: configure remote D1/R2, replace the
   `database_id` placeholder, apply migrations remotely, set
   `RATE_LIMIT_PEPPER`, and deploy.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` when touching the app), then this
handoff. Inspect `git status`, `git log --oneline -8`, and verify the described
state against the repository. Load only the relevant `docs/architecture.md`
sections and ADRs; do not preload the whole `docs/` tree. Preserve all existing
changes. Use Bun 1.4.5 or newer and Node >= 22.13 (nvm default 26.14.0); a fresh
checkout needs `bun install` and one `expo start` to generate the gitignored
`apps/mobile/expo-env.d.ts` and typed routes. Currency is EUR-only and explicit
(ADR-0006). Identity is ADR-0007/0008: Supabase verifies credentials, local D1
hashed sessions are authoritative, only `/auth/exchange` accepts a Supabase JWT,
and domain requests use the local session only. tRPC procedures live in the pure
`packages/trpc` package; `apps/api` owns runtime services and mounts `/trpc`
after the auth/origin middleware. Mobile imports only the `AppRouter` type and
uses `httpLink` + TanStack Query; `/auth` stays REST. Do not use
`httpBatchLink` without a tRPC-aware auth link. Join codes are 30-day host-only
capabilities: use `trip.getJoinCode`/`trip.rotateJoinCode` as host only, and
`trip.join` for redemption. Do not expose the code in trip DTOs or to non-hosts,
and do not distinguish invalid/expired/locked codes. Join limits are 20/IP and
100/code per 10 minutes. Removed members reactivate; merged guest history is not
rewritten. ADR-0012 is Proposed for payment shares (1..N), self-service own-item claims,
host moderation, and optional receipt-creator moderation via a host-only trip
setting; read it and resolve its open questions before writing schema/API/UI
code. There is no payer attribution, receipt flow, claim/settlement write,
balance endpoint, or conflict-resolution UI yet. The merge-aware query layer is
implemented: use `listTripMemberPrincipals` + `toPrincipalContributions` for
balances, and call `checkItemClaimIntegrity` / `checkSettlementIntegrity`
before any claim or settlement write. The manual web smoke test has verified
guest creation, Google merge, sign-out/re-login, host invite, and cross-browser
join; native/device, magic-link retry, CAPTCHA, and deployment remain
unverified. Do not deploy or run remote migrations without authorization.
