# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and Phase 2 API/identity are
complete. This session hardened the **principal-keyed trip/receipt query layer**
after review: merge-aware principal attribution, D1 bound-parameter chunking,
receipt-confirmation gating on claims, and tighter contribution contracts. The
changes are query-layer only; no HTTP/tRPC endpoint, write mutation, schema
migration, or mobile screen was added.

**The next development step is authorized trip/member/receipt endpoints and the
claim/settlement write path that calls the new integrity checks.**

## Status

- Completed this session:
  - **Merge-aware principal resolution.** `listTripMemberPrincipals` now
    follows `principal_merges` for guest→account redirects and resolves an
    unresolved conflict row through `merged_into_member_id`. It fails closed on
    a null principal, an unknown conflict target, inconsistent targets, or a
    guest with multiple merge targets. Removed memberships are still included.
  - **Merged guest trip history.** `listTripsForPrincipal` follows the same
    merge audit and returns one membership per trip. The account's own
    membership wins over a merged guest row; removed guest history remains
    visible without rewriting financial rows. Tests use `mergeGuestIntoAccount`
    with active, removed, and conflicting memberships.
  - **D1 bound-parameter chunking.** Added `chunkValues`/`90`-id chunks in
    `packages/db/src/queries/batching.ts` and used it for trip, principal, and
    member `IN` lists. A principal with more than 100 trips and a claim set over
    100 members are now covered by tests.
  - **Receipt-confirmation gate.** `checkItemClaimIntegrity` returns
    `receipt_not_confirmed` for an unconfirmed receipt before validating
    members. This enforces the ADR-0005 rule that only confirmed receipts feed
    allocation. The check still does not reject removed/merged members; that
    membership policy remains endpoint work.
  - **Mapping contract.** `toPrincipalContributions` now returns every linked
    principal, including zero-contribution members, and rejects negative
    amounts in addition to duplicate links, unknown members, and non-integers.
    `loadMembersById` selects only `id`/`tripId`.
  - **Tests.** Added 3 shared cases (zero contributions, negative amounts,
    non-integer) and 5 API cases (merged active/removed/conflicting rows,
    ambiguous merge, >100 trip ids, >100 claimed members, unconfirmed receipt).
  - **Docs.** Updated `docs/architecture.md`, ADR-0004, `README.md`, and this
    handoff. No new ADR was needed: the merge redirect and confirmation rule
    implement existing ADR-0004/0005/0007 decisions.
- In progress:
  - None in code.
- Prior work still in place:
  - API auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS
    verification, local hashed sessions, guest upgrade/merge, CORS, D1 rate
    limits, hourly cleanup. Do not regress the ADR-0008 invariants.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1 only.
  - Currency EUR-only (ADR-0006); Phase 1 domain logic and contracts complete.
  - Mobile client auth (ADR-0008 Phase 3) implemented and smoke-tested on web
    and a physical Pixel 10a local Android development build.

## Decisions and Constraints

- **The effective principal is the balance key.** `trip_members.id` is per trip;
  the same person has a different member id in every trip. Never pass member ids
  to `buildBalances` / `simplifyAcrossTrips`. Use
  `listTripMemberPrincipals` + `toPrincipalContributions`.
- **Merges are resolved at read time, not by rewriting rows.**
  `mergeGuestIntoAccount` intentionally leaves removed and conflicting guest
  rows untouched. `listTripMemberPrincipals` follows `principal_merges` and
  `merged_into_member_id` instead. Do not "fix" this by updating historical
  `principal_id` values; the `(trip_id, principal_id)` unique index can conflict
  and financial history must stay attributable.
- **One principal per row, fail closed.** A null `principal_id`, an unknown
  conflict target, a target/merge disagreement, or multiple merge targets for
  one guest is data corruption and throws. Ambiguous merges are also covered by
  an API test that inserts conflicting audit rows.
- **Trip history includes merged guests.** `listTripsForPrincipal` returns one
  membership per trip: the account's own row wins, otherwise a merged guest row
  (including a removed one) is used. The returned `member.principalId` can
  therefore still be a guest id; use `listTripMemberPrincipals` for balances.
  `findTripAccess` remains the active-membership authorization query.
- **Conflict duplicate claims remain open.** Attribution now maps both conflict
  rows to the account, but if the guest and account rows both claim the same
  item, the person can still be allocated twice until conflict resolution
  transfers/removes claims. Record this in the conflict-resolution work; do not
  treat the balance mapping as a complete conflict fix.
- **D1 bound parameters are capped at 100.** `batching.ts` uses 90 ids per query
  for headroom. Any new query taking an unbounded id list must chunk rather than
  bind the whole array.
- **Claims require a confirmed receipt.** `checkItemClaimIntegrity` rejects
  `confirmedAt === null` before member validation. Removed/merged-member policy
  is still explicit endpoint work (ADR-0003); the check only enforces
  confirmation plus cross-trip integrity.
- **Integrity checks are read-only and advisory.** They do not authorize the
  caller. The future mutation must authorize the principal for the specific
  trip, call the matching check, apply the remaining membership policy, and
  write. D1 has no interactive transaction: a `db.batch` makes the writes atomic
  but does not include the checks, so keep the checked relationships stable (no
  current mutation changes a receipt/member trip).
- **No payer attribution exists yet.** `receipts` has no payer column, so
  `paidCents` cannot be derived from persisted data. The mapping accepts
  caller-supplied paid/owed amounts and must not infer a payer from the uploader
  or client. Designing payer attribution is an open decision.
- **Money.** Keep all amounts integer cents and EUR-only (ADR-0006). The mapping
  does not divide, convert, or re-round. Negative contribution amounts are now
  rejected; each total still passes through `toCents`.
- **No new dependencies.** The mapping reuses `packages/shared`; the DB helpers
  reuse Drizzle and the existing `Database` type. Do not add a `packages/db` →
  `packages/shared` dependency just to share types.
- **No EAS.** Local Android builds use `expo-dev-client` and the local
  toolchain. Do not commit EAS configuration or a project id.
- **No remote migration/deployment.** `database_id` is still a placeholder and
  no remote D1/R2 resource exists.

## Files

- `packages/db/src/queries/batching.ts` — `chunkValues`, 90-id D1 chunk size.
- `packages/db/src/queries/trips.ts` — merge-aware
  `listTripMemberPrincipals`, one-row-per-trip `listTripsForPrincipal`, existing
  reads and `findTripAccess`.
- `packages/db/src/queries/integrity.ts` — receipt-confirmation claim gate,
  chunked member lookup, narrowed member select.
- `apps/api/test/trip-queries.test.ts` — 15 cases total, including the 5 new
  merge, ambiguity, chunking, and confirmation cases.
- `packages/shared/src/debts.ts` — zero-contribution output and negative-amount
  rejection in `toPrincipalContributions`.
- `packages/shared/src/debts.test.ts` — 7 mapping cases total.
- `docs/architecture.md` — snapshot counts, claims/balances, §7, and open issues.
- `docs/decisions/0004-debt-simplification.md` — merge-aware mapping and
  contract consequences.
- `README.md` — test counts and query-layer status.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `7aa5270`. HEAD before this session was
  `0a8cd0a`, so local `main` is seven commits ahead of `origin/main`.
- This session committed the query-layer hardening:
  - `3f2a709` — `fix(shared): tighten principal contribution mapping`
  - `f0e83a0` — `fix(db): resolve merged principals and bound D1 reads`
  - a final `docs:` commit containing this handoff, the architecture notes,
    ADR-0004, and README counts.
- No remote push, migration, or deployment was performed.
- No EAS configuration is committed and no EAS build was used.
- `.dsh/` remains ignored.

## Verification

- `bun run lint` — passed, 144 files checked (Biome).
- `bun run typecheck` — passed 4/4 workspaces (shared, db, api, mobile).
- `bun run test` — passed: 97 `bun:test` cases in `packages/shared` (6 files),
  83 Vitest cases in `apps/api` (8 files, including 15 in `trip-queries`), and
  22 `bun:test` cases in `apps/mobile` (5 files); 202 total.
- `git diff --check` — passed after the code and docs edits.
- The API tests ran against local D1 through `@cloudflare/vitest-plugin`;
  migrations `0000`–`0003` are applied by the test setup. No remote database was
  touched.
- Not run: mobile/device smoke tests (no mobile code changed), `bun audit`,
  `expo export`, remote migrations, or deployment.

## Open Issues / Assumptions

- **Conflict duplicate claims.** If an unresolved conflict leaves a guest and
  account row both claiming the same item, attribution to one principal can
  double-count that item. The conflict-resolution UX must transfer or remove
  claims.
- **No claim/settlement writes or endpoints.** The integrity checks are
  implemented but no mutation calls them yet. The write path must authorize the
  principal for the specific trip, call the matching check, reject unconfirmed
  receipts (claims), apply the removed/merged-member policy, and persist
  atomically. Failing checks must write nothing.
- **Removed/merged-member claims are not rejected by the checks.** ADR-0003
  still requires the API to sanitize stale claims before `splitReceipt`; the
  active-membership claim policy is future endpoint work.
- **Integrity failures are data-only.** They return reasons plus opaque ids; the
  future API must map them to public errors without leaking trip existence or
  internal ids.
- **No payer attribution.** The balance layer can map keys but cannot yet
  compute `paidCents` from persisted receipts. Decide the data model and record
  an ADR before adding a `payer` column or inferring a payer.
- **`listTripsForPrincipal` prefers the account row.** A merged guest trip is
  included even when the account row is removed; do not use this read for
  authorization. `findTripAccess` remains authoritative.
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
   responses indistinguishable from not-found. Use the merge-aware balance
   helpers for any balance response.
2. Add claim-set and settlement write paths that call
   `checkItemClaimIntegrity` / `checkSettlementIntegrity` before writing, in an
   atomic D1 batch or transaction, with tests proving a failed check writes
   nothing. Claims must reject unconfirmed receipts; decide and implement the
   removed/merged-member policy.
3. Design receipt payer attribution (member/principal payer, who may set it,
   how it interacts with split/settlement recalculation) and record it in an ADR
   before a balance endpoint depends on it.
4. Add join-code, soft-removed member reactivation, and the mobile trip/join
   flow.
5. Finish guest/account lifecycle cleanup, account deletion, and merge conflict
   resolution UX, including same-item duplicate claims.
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
session only. The merge-aware query layer is implemented: use
`listTripMemberPrincipals` + `toPrincipalContributions` for balances (it follows
`principal_merges` and `merged_into_member_id`), and call
`checkItemClaimIntegrity` / `checkSettlementIntegrity` before any claim or
settlement write. Claims now require a confirmed receipt. D1 has no interactive
transaction, so run the checks before the write and keep trip associations
stable. Same-item duplicate claims across an unresolved merge conflict remain
open. There is no receipt payer attribution yet, so do not infer `paidCents`.
Do not add trip, balance, or join endpoints without first wiring
resource-specific authorization and the integrity checks. Google login, the core
web flows, and the local Android development build are verified; native
magic-link retry, GitHub, and CAPTCHA remain optional. Do not re-add `token_hash`
auto-verification. The local Android build uses `expo-dev-client` and
`expo run:android`; EAS configuration is not used. `expo lint` is broken under
TypeScript 7; use root Biome. Do not deploy or run remote migrations without
authorization.
