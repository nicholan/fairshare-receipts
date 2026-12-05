# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and Phase 2 API/identity remain in
place. This session added the first domain vertical slice: a pure tRPC contract
package, authorized trip create/list/get procedures, and mobile trip
list/create/detail screens using TanStack Query.

The next development step is the join-by-code flow and its policy, followed by
receipt payer attribution and the receipt/claim/balance path. Do not expose the
stored join code or add balance endpoints before those decisions are recorded.

## Status

- Completed this session:
  - **Pure tRPC contract package.** Added `packages/trpc`
    (`@fairshare/trpc`) with a transport-neutral context (`caller` +
    `services`), `protectedProcedure`, trip procedures, and a shared-vocabulary
    error formatter. The package root is type-only; the runtime router is the
    `./router` subpath for `apps/api`. A purity test rejects imports of
    `@fairshare/db`, Drizzle, Hono, Cloudflare, React, or Expo (ADR-0009).
  - **Shared trip contracts.** Added `tripSummary`, `tripDetail`,
    `tripMemberSummary`, `tripListResponse`, and `tripGetInput`; added
    `apiErrorInfoSchema`; moved `isoTimestampSchema` to `common.ts`. The create
    input is strict and no longer accepts `participantNames` (ADR-0010).
  - **Atomic trip creation.** Added `createTripWithHost` using a D1 batch and a
    shared unique-constraint helper. The API service generates ids and a join
    code, retries code collisions, and never inserts a null-principal
    membership. No migration was needed.
  - **API mount and services.** Added `apps/api/src/trpc/services.ts` (trip
    DTO mapping and authorization) and `mount.ts` (fetch handler). `/trpc` is
    mounted after the global db/auth/origin middleware, with a 64 KiB body cap,
    `Cache-Control: no-store`, and sanitized internal-error logging. `/auth`
    remains REST.
  - **Mobile transport and cache boundary.** Added the tRPC `httpLink` client,
    an absolute-URL→same-origin-path adapter that delegates to the existing
    `authorizedFetch`, tRPC error normalization, a retry policy, and a per-tree
    TanStack Query client. `AuthProvider` clears the query cache synchronously
    before a principal change, including guest→account upgrades and merges.
  - **Mobile trip screens.** Added a Trips tab and list/create/detail screens.
    The detail shows active, non-conflict members and `viewerMemberId`; no
    receipt, claim, balance, settlement, or join UI was added.
  - **Tests and docs.** Added 3 shared tests, 10 tRPC contract tests, 9 API
    integration tests, and 17 mobile tests. Updated architecture, AGENTS,
    README, subproject READMEs, the ADR index, and ADR-0009/0010.
- In progress:
  - None in code. The docs/handoff commit contains the architecture, ADR, and
    status updates for this session.
- Prior work still in place:
  - Auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification,
    local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, hourly
    cleanup. Do not regress ADR-0008.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1 only.
  - Query layer: merge-aware principal attribution, chunked D1 reads, and
    claim/settlement integrity checks.
  - Currency EUR-only (ADR-0006); extraction contract only; no OCR/LLM.

## Decisions and Constraints

- **tRPC lives in a pure package.** `packages/trpc` owns procedures, context
  ports, and the error formatter. It must not import `packages/db`, Drizzle,
  Hono, Cloudflare globals, React, React Native, Expo, or application code.
  `apps/api` owns runtime services, D1, Hono, and Cloudflare wiring (ADR-0009).
- **Mobile imports the router type only.** Use
  `import type { AppRouter } from "@fairshare/trpc"`. Never import the runtime
  `@fairshare/trpc/router` into mobile. The package root intentionally has no
  runtime exports.
- **`httpLink`, not `httpBatchLink`.** A mixed tRPC batch is not an HTTP 401, so
  the existing single 401 refresh/retry would be skipped; replaying a batch
  could re-execute mutations. Add batching only with a tRPC-aware auth link and
  tests.
- **The shared error vocabularies meet in `data.apiError`.** REST keeps
  `{ error: { code, message, retryAfterSeconds? } }`. tRPC keeps its native
  outer envelope and puts the same object in `error.data.apiError`. Internal and
  input-validation messages are generic; stacks are stripped. Client
  normalization lives in `apps/mobile/src/trpc/errors.ts`.
- **Trip creation derives the host from the session.** `hostName` is display
  only. The create input is strict; `participantNames` is rejected rather than
  ignored. Invite placeholders need a separate claim/join design (ADR-0010).
- **Join code is stored but never returned.** It is generated with
  `createJoinCode`; collision retries are bounded at 5. Do not expose it until
  the join endpoint's TTL, lockout, rotation, and visibility policy exists.
- **Trip member responses exclude sensitive fields.** No `principalId`,
  `joinCode`, `imageKey`, raw Drizzle rows, balances, or payer data. `trip.get`
  returns active, non-conflict members and `viewerMemberId`; removed and
  conflict/history members are deferred.
- **`trip.list` is session-scoped.** It uses `listTripsForPrincipal`, never a
  caller-supplied principal id, and filters removed memberships. `trip.get`
  uses `findTripAccess`; non-members, removed members, and missing trips all
  return `not_found`.
- **Join codes and trip creation are not rate-limited yet.** The `/trpc` body
  cap is 64 KiB. Add explicit abuse controls with the join/creation follow-up.
- **Query cache is principal-scoped.** `AuthProvider` calls
  `onSessionBoundary` before changing principal state; the root clears and
  cancels queries. Do not persist receipt data. A same-principal token refresh
  must not clear the cache.
- **Do not enable tRPC method override.** The global cookie-origin guard covers
  cookie-bearing tRPC mutations; a GET mutation must not bypass it.
- **No payer attribution.** `receipts` still has no payer column; do not infer
  `paidCents` from the uploader, client, or total. Record an ADR before adding a
  payer or balance endpoint.
- **No new migration in this session.** The schema already supported the trip
  slice. Remote migration/deployment remains unauthorized.
- **No new UI beyond trips.** Receipts, claims, balances, settlements, and join
  screens are next.

## Files

- `packages/trpc/` — pure tRPC package: context ports, router, procedures,
  error formatter, package-purity test, and fake-service contract tests.
- `packages/shared/src/schemas/trip.ts` — strict create input and trip DTOs.
- `packages/shared/src/schemas/api.ts` — shared error info and REST envelope.
- `packages/shared/src/schemas/common.ts` — exported ISO timestamp schema.
- `packages/db/src/queries/trips.ts` — `createTripWithHost` D1 batch.
- `packages/db/src/queries/errors.ts` — unique-constraint helper.
- `apps/api/src/trpc/services.ts` — trip services, DTO mapping, authorization.
- `apps/api/src/trpc/mount.ts` — `/trpc` fetch handler and no-store wrapper.
- `apps/api/src/app.ts` — mount, body limit, middleware order.
- `apps/api/test/trips-trpc.test.ts` — trip tRPC integration tests.
- `apps/mobile/src/trpc/` — client, URL adapter, errors, retry policy, query
  client, provider, focus manager, and tests.
- `apps/mobile/src/app/_layout.tsx` — Query/Auth/tRPC provider tree.
- `apps/mobile/src/auth/auth-context.tsx` — session-boundary cache clearing.
- `apps/mobile/src/app/(tabs)/trips.tsx` — trips list.
- `apps/mobile/src/app/trip/new.tsx` — trip create form.
- `apps/mobile/src/app/trip/[tripId].tsx` — trip detail.
- `docs/decisions/0009-trpc-contract-package.md` — transport/boundary decision.
- `docs/decisions/0010-trip-creation-host-and-placeholders.md` — trip creation.
- `docs/architecture.md`, `AGENTS.md`, `README.md`, subproject READMEs — updated
  boundaries, status, test counts, and open issues.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `4a95c77`.
- Commits this session:
  - `178e55d` — `feat: add tRPC trip slice across API and mobile`
  - the final `docs:` commit — ADR-0009/0010, architecture, AGENTS, READMEs,
    and this handoff
- Working tree is clean.
- No remote push, production migration, or deployment was performed.
- `.dsh/` remains ignored. `.expo/` is generated and ignored; the local typed
  routes needed one `expo start` to regenerate after adding trip routes.

## Verification

- `bun run lint` — passed, 174 files checked (Biome).
- `bun run typecheck` — passed 5/5 workspaces (shared, db, trpc, api, mobile).
- `bun run test` — passed 241 tests:
  - 100 `bun:test` cases in `packages/shared` (6 files)
  - 10 `bun:test` cases in `packages/trpc` (2 files)
  - 92 Vitest cases in `apps/api` (9 files, including 9 trip tRPC cases)
  - 39 `bun:test` cases in `apps/mobile` (9 files, including 17 tRPC/query
    cases)
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/fairshare-web-export` — passed; the bundle includes the trip routes.
- `cd packages/db && bunx drizzle-kit check` — passed.
- `git diff --check` — passed before the feature and docs commits.
- Not run: manual web/native smoke test, Android build, live Supabase flows,
  remote migrations, or deployment. The Vitest API suite used local D1 through
  `@cloudflare/vitest-plugin`; no remote database was touched.

## Open Issues / Assumptions

- **Join policy.** The join code is stored but not exposed. TTL, failed-attempt
  lockout, rotation, per-code/per-IP limits, and soft-removed-member
  reactivation are still undecided and unimplemented.
- **No receipt/claim/balance path.** Receipt entry/review, item claims,
  settlement writes, and balances are not built. The integrity checks are
  read-only and must be called by the future writes inside a stable
  authorization/write sequence.
- **No payer attribution.** `paidCents` cannot be derived from persisted
  receipts. Record the payer model before balance endpoints.
- **Conflict/history members.** `trip.get` hides removed and merged-conflict
  members. Same-item duplicate claims across an unresolved merge conflict and a
  history/conflict UI remain open.
- **Trip creation abuse controls.** The `/trpc` body cap is the only bound;
  there is no per-principal creation rate limit yet.
- **`trip.list` edge.** It lists active preferred memberships but authorization
  uses `findTripAccess`; a data-inconsistent merged/conflict row could appear
  in the list and return 404 on open. The merge/conflict work should verify
  list/detail consistency.
- **No batching.** Revisit only with a tRPC-aware auth link and a mixed/401 test.
- **Client error mapping is a helper, not a link.** `toApiClientError` and
  `describeDomainError` normalize tRPC failures; there is no custom tRPC link.
  Non-tRPC pre-handler failures (origin guard, body limit) can surface as a
  generic invalid-response error.
- **Manual UI verification.** Web export and typecheck passed, but no browser
  or device smoke test was performed this session. The pre-existing local
  `Secure` cookie caveat on `http://localhost` still applies.
- **No package/db test runner.** `packages/db` query behavior is covered through
  the API Vitest suite.
- **Remote deployment.** `database_id` is still a placeholder; Wrangler is not
  authenticated; no remote D1/R2 migration or deployment.
- **Pre-existing tooling notes.** `expo lint` is unusable under TypeScript 7;
  use root Biome. Expo SDK patch drift and Bun duplicate-package warnings are
  pre-existing.

## Next Steps

1. Implement join-by-code with a written TTL/lockout/visibility policy,
   per-code/per-IP limits, and soft-removed-member reactivation. Add the mobile
   join screen and expose the host's code only after that policy is recorded.
2. Record the receipt payer-attribution ADR, then add receipt entry/review and
   item claims. Claims must require a confirmed receipt and reject removed or
   merged members according to the recorded policy.
3. Add settlement writes and balance endpoints using
   `checkItemClaimIntegrity` / `checkSettlementIntegrity`, with tests proving a
   failed check writes nothing.
4. Implement OCR → parser → quality gate → vision-LLM escalation and the
   evaluation harness against a labeled receipt corpus.
5. Resolve guest-merge conflict claims, add member history/conflict UI, and
   finish account deletion/lifecycle cleanup.
6. After explicit authorization: configure remote D1/R2, replace the
   `database_id` placeholder, apply migrations, set `RATE_LIMIT_PEPPER`, and
   deploy.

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
`httpBatchLink` without a tRPC-aware auth link. Trip creation derives the host
from the session, rejects `participantNames`, and does not expose the join code.
`trip.get` returns active, non-conflict members and `viewerMemberId`; non-members
and missing trips are both `not_found`. The query cache is cleared on principal
changes. There is no payer attribution, receipt flow, claim/settlement write,
balance endpoint, or conflict-resolution UI yet. The merge-aware query layer is
implemented: use `listTripMemberPrincipals` + `toPrincipalContributions` for
balances, and call `checkItemClaimIntegrity` / `checkSettlementIntegrity`
before any claim or settlement write. Do not deploy or run remote migrations
without authorization.
