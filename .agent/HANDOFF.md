# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and Phase 2 API/identity are
complete. This session built the **principal-keyed trip/receipt query layer**
and the **query-layer cross-trip integrity checks** that the handoff gated
before any trip, balance, join, or receipt endpoint. The mapping, reads, and
failing-path integrity tests are implemented. No HTTP/tRPC endpoint, write
mutation, schema migration, or mobile screen was added.

**The next development step is authorized trip/member/receipt endpoints and the
claim/settlement write path that calls the new integrity checks.**

## Status

- Completed this session:
  - **Principal-keyed balance input.** Added `toPrincipalContributions` to
    `packages/shared/src/debts.ts`. It rewrites member-keyed `paidCents` /
    `owedCents` rows as principal-keyed `ContributionInput`s, sums multiple
    contributions and multiple member rows for the same principal, dedupes
    nothing silently, rejects duplicate member links and unknown members, and
    orders output by principal id. Amounts still pass through `toCents`; no
    floating point or currency conversion was introduced.
  - **Trip/member/receipt reads.** Added `getTrip`, `listTripMembers`,
    `listTripsForPrincipal`, and `listTripMemberPrincipals` in
    `packages/db/src/queries/trips.ts`; added `getReceipt`,
    `listReceiptsForTrip`, and `getReceiptItem` in
    `packages/db/src/queries/receipts.ts`. All use parameterized Drizzle APIs.
  - **Cross-trip integrity checks.** Added `checkItemClaimIntegrity` and
    `checkSettlementIntegrity` in `packages/db/src/queries/integrity.ts`:
    - a claim resolves the item through its receipt to get the trip, then
      requires every claimed member to belong to that trip;
    - a settlement requires the trip to exist and both members to belong to
      that exact trip, and rejects identical members;
    - results are typed failure unions, not thrown exceptions, so the future
      API layer can map them to its error contract. The checks are read-only and
      do not replace authentication or membership authorization.
  - **Tests.** Added 4 shared cases for the mapping (including aggregation of one
    principal with different member ids across two trips) and 10 API cases for
    reads, mapping, and claim/settlement success/failure paths. The API suite
    runs against local D1 with migrations.
  - **Docs.** Updated `docs/architecture.md` (snapshot, package boundaries,
    claims/balances flow, persistence, open questions), ADR-0004's implementation
    references, `README.md` status, and stale facts in `AGENTS.md` (twelve
    tables, current query layer, mobile test runner). No new ADR was needed: the
    member → principal mapping and cross-trip rules were already recorded in
    ADR-0004 and the schema comments; this session implemented them.
- In progress:
  - None in code. Remaining auth provider checks are optional follow-ups, not
    blockers for the query layer.
- Prior work still in place:
  - API auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS
    verification, local hashed sessions, guest upgrade/merge, CORS, D1 rate
    limits, hourly cleanup. Do not regress the ADR-0008 invariants.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1 only.
  - Currency EUR-only (ADR-0006); Phase 1 domain logic and contracts complete.
  - Mobile client auth (ADR-0008 Phase 3) implemented and smoke-tested on web
    and a physical Pixel 10a local Android development build.

## Decisions and Constraints

- **The principal id is the stable balance key.** `trip_members.id` is per trip;
  the same person has a different member id in every trip. Never pass member ids
  to `buildBalances` / `simplifyAcrossTrips`. Use
  `listTripMemberPrincipals` + `toPrincipalContributions`.
- **The mapping fails closed.** Duplicate member links, contributions for an
  unknown member, a non-integer amount, or a membership with a null
  `principal_id` are errors, not silently dropped rows. Migration `0001`
  backfilled `principal_id`; the column is nullable only for pre-migration rows.
- **Removed members remain in history.** `listTripMembers`,
  `listTripsForPrincipal`, and `listTripMemberPrincipals` include removed
  memberships so financial history and cross-trip balances stay complete.
  `findTripAccess` remains the active-membership authorization query; future UI
  must filter `removedAt` itself.
- **Integrity checks are read-only.** `checkItemClaimIntegrity` and
  `checkSettlementIntegrity` must be called by the future claim/settlement
  mutation before insert. They do not authorize the caller; the API must still
  run `requireTripMember` / resource-specific authorization first.
- **Claims are a set.** `checkItemClaimIntegrity` accepts the full proposed
  member-id set, deduplicates it, and treats an empty set as a valid unclaim
  (the item must still exist). Validate every proposed row, not just one.
- **Settlements are trip-scoped.** Both member rows must belong to the supplied
  `trip_id`; the schema FKs cannot express this. The check also rejects a
  missing trip and identical members.
- **No payer attribution exists yet.** `receipts` has no payer column, so
  `paidCents` cannot be derived from persisted data. The new mapping accepts
  caller-supplied paid/owed amounts and must not infer a payer from the uploader
  or client. Designing payer attribution is an open decision.
- **Money.** Keep all amounts integer cents and EUR-only (ADR-0006). The mapping
  does not divide, convert, or re-round; it only sums safe integers.
- **No new dependencies.** The mapping reuses `packages/shared`; the DB helpers
  reuse Drizzle and the existing `Database` type. Do not add a `packages/db` →
  `packages/shared` dependency just to share types.
- **No EAS.** Local Android builds use `expo-dev-client` and the local
  toolchain. Do not commit EAS configuration or a project id.
- **No remote migration/deployment.** `database_id` is still a placeholder and
  no remote D1/R2 resource exists.

## Files

- `packages/shared/src/debts.ts` — `MemberPrincipalLink`,
  `MemberContributionInput`, `toPrincipalContributions`.
- `packages/shared/src/debts.test.ts` — mapping aggregation, duplicate
  contributions, unknown-member and duplicate-link failures.
- `packages/db/src/queries/trips.ts` — `getTrip`, `listTripMembers`,
  `listTripsForPrincipal`, `listTripMemberPrincipals`; existing `findTripAccess`.
- `packages/db/src/queries/receipts.ts` — `getReceipt`, `listReceiptsForTrip`,
  `getReceiptItem` (item → receipt join).
- `packages/db/src/queries/integrity.ts` — `checkItemClaimIntegrity`,
  `checkSettlementIntegrity`, typed failure unions.
- `packages/db/src/index.ts` — exports the new query modules.
- `apps/api/test/trip-queries.test.ts` — 10 D1-backed cases for reads, principal
  aggregation across two trips, and claim/settlement failing paths.
- `docs/architecture.md` — snapshot, §2/§3/§5/§7/§10 updated.
- `docs/decisions/0004-debt-simplification.md` — implementation references and
  mapping/payer consequences.
- `README.md` — status counts and query-layer row.
- `AGENTS.md` — corrected table count, current query state, and test runner fact.

## Git State

- Branch `main`; `origin/main` is at `7aa5270`.
- Local main adds the prior handoff commit `65b5bf3`, this session's
  `3d35371` (shared principal mapping), `6c4912b` (db reads + integrity checks),
  and the docs/handoff commit containing this file. No remote push was made.
- No EAS configuration is committed and no EAS build was used.
- No deployment, remote D1/R2 resource, or remote migration was performed.
  `.dsh/` remains ignored.

## Verification

- `bun run lint` — passed, 143 files checked (Biome).
- `bun run typecheck` — passed 4/4 workspaces (shared, db, api, mobile).
- `bun run test` — passed: 94 `bun:test` cases in `packages/shared` (6 files),
  78 Vitest cases in `apps/api` (8 files), and 22 `bun:test` cases in
  `apps/mobile` (5 files); 194 total.
- `git diff --check` — passed after the code and docs edits.
- The new API tests ran against local D1 through `@cloudflare/vitest-plugin`;
  migrations `0000`–`0003` are applied by the test setup. No remote database was
  touched.
- Not run: mobile/device smoke tests (no mobile code changed), `bun audit`,
  `expo export`, remote migrations, or deployment.

## Open Issues / Assumptions

- **No payer attribution.** The balance layer can map keys but cannot yet
  compute `paidCents` from persisted receipts. This blocks a complete balance
  endpoint, not the mapping itself. Decide the data model and record an ADR
  before adding a `payer` column or inferring a payer.
- **No claim/settlement writes or endpoints.** The integrity checks are
  implemented but no mutation calls them yet. The write path must:
  authorize the principal for the specific trip, call the matching check, and
  persist atomically (a D1 batch for claim-set replacement). Failing checks must
  write nothing.
- **Stale/removed-member claims are not rejected by the new checks.** They only
  enforce cross-trip integrity. ADR-0003 still requires the API to sanitize
  stale claims before `splitReceipt`; the active-membership/claim policy is
  future endpoint work.
- **Integrity failures are data-only.** They return reasons plus opaque ids; the
  future API must map them to public errors without leaking trip existence or
  internal ids.
- **`listTripsForPrincipal` / `listTripMembers` include removed memberships.**
  This is deliberate for history/balances; UI and authorization code must not
  treat the list as active access.
- **`packages/db` still has no dedicated test runner.** New query tests live in
  the API Vitest suite; keep that pattern until a db runner exists.
- **A null `principal_id` throws in `listTripMemberPrincipals`.** This is a
  fail-closed invariant; migration `0001` backfilled existing rows, and new
  membership code must always set it.
- **Remaining auth checks.** Native magic-link retry after the Supabase email
  rate limit, GitHub, CAPTCHA, and a manual cold-restart check are optional
  follow-ups. Google, web auth, and the local Android build are verified.
- **Remote deployment is not set up.** `database_id` is a placeholder; Wrangler
  is not authenticated; no remote D1/R2 or migrations.
- **Pre-existing tooling notes.** `expo lint` is unusable under TypeScript 7;
  use root Biome. Expo SDK patch drift and Bun duplicate-package warnings are
  pre-existing.

## Next Steps

1. Add authorized trip/member/receipt read endpoints (HTTP or the agreed tRPC
   layer) using `findTripAccess` / `requireTripMember`; keep non-member
   responses indistinguishable from not-found.
2. Add claim-set and settlement write paths that call
   `checkItemClaimIntegrity` / `checkSettlementIntegrity` before writing, in an
   atomic D1 batch or transaction, with tests proving a failed check writes
   nothing.
3. Design receipt payer attribution (member/principal payer, who may set it,
   how it interacts with split/settlement recalculation) and record it in an ADR
   before a balance endpoint depends on it.
4. Then add join-code, soft-removed member reactivation, and the mobile
   trip/join flow.
5. Continue guest/account lifecycle cleanup, account deletion, and merge
   conflict resolution UX.
6. Continue the receipt extraction pipeline and evaluation harness.
7. After explicit authorization: configure remote D1/R2, replace the placeholder
   `database_id`, apply migrations remotely, and set `RATE_LIMIT_PEPPER` as a
   Worker secret.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` when touching the app), then this
handoff. Inspect `git status`, `git log --oneline -8`, and verify the described
state against the repository. Load only the relevant `docs/architecture.md`
sections and ADRs; do not preload the whole `docs/` tree. Preserve all existing
changes. Use Bun 1.4.5 or newer and Node >= 22.13 (nvm default 26.14.0); a fresh
checkout needs `bun install` and one `expo start` to generate the gitignored
`apps/mobile/expo-env.d.ts`. Currency is EUR-only and explicit (ADR-0006).
Identity is ADR-0007/0008: Supabase verifies credentials, local D1 hashed
sessions are authoritative, only `/auth/exchange` accepts a Supabase JWT, only
PKCE `/auth/callback` codes are accepted, and domain requests must use the local
session only. The principal-keyed query layer is implemented: use
`listTripMemberPrincipals` + `toPrincipalContributions` for balances, and call
`checkItemClaimIntegrity` / `checkSettlementIntegrity` before any claim or
settlement write. There is no receipt payer attribution yet, so do not infer
`paidCents`. Do not add trip, balance, or join endpoints without first wiring
resource-specific authorization and the integrity checks. Google login, the core
web flows, and the local Android development build are verified; native
magic-link retry, GitHub, and CAPTCHA remain optional. Do not re-add `token_hash`
auto-verification. The local Android build uses `expo-dev-client` and
`expo run:android`; EAS configuration is not used. `expo lint` is broken under
TypeScript 7; use root Biome. Do not deploy or run remote migrations without
authorization.
