# Agent Session Handoff

## Goal

FairShare Receipts — ADR-0012 is accepted and the server-first payment-share,
self-service claim, and moderation slice is implemented. Receipt
creation/review/confirmation, mobile receipt/claim UI, balance endpoints,
settlement writes, OCR, and deployment remain future work.

## Status

- Completed this session:
  - **ADR-0012 accepted.** Resolved all nine open questions: host + receipt
    creator edit payment shares; exact-sum shares required to confirm and
    financial fields locked after confirmation; unclaimed items stay in the
    ADR-0003 bucket; append-only audit events for claims and removals; creator
    content authority independent of the claim-moderation setting; every active
    host has host powers; merge-resolved creator with host-only fallback; and
    all claim/share mutations blocked once a settlement exists.
  - **Schema and migration `0004`.** Added `receipt_payment_shares`,
    `item_claim_events`, `receipts.created_by_member_id`, and
    `trips.claim_moderation_mode`. Fourteen tables total. Migration applied to
    local D1 only; no remote migration or deployment.
  - **Shared contracts.** Payment-share set/response and positive-cents schemas,
    `paymentSharesSumToTotal`, self-claim toggle, moderation input/response,
    trip claim-moderation update/response, `claimModerationMode` in trip detail,
    and removal of the rejected coordinator-style `claimSetInputSchema`.
  - **DB queries.** `list/replaceReceiptPaymentShares`,
    `listActiveTripMemberIds`, `updateTripClaimModerationMode`,
    `get/add/removeItemClaim`, and `hasTripSettlements`. Claim transitions and
    their `item_claim_events` rows are written in one D1 batch; removal uses a
    conditional `INSERT ... SELECT` so retries do not duplicate history.
  - **tRPC/API.** Added `trip.updateClaimModeration`,
    `receipt.setPaymentShares`, `claim.setOwn`, and `claim.moderate`. The server
    derives the claimant from the caller's active membership and enforces
    host/creator authorization, active share members, the exact share sum, the
    confirmed-receipt gate, and the settlement freeze.
  - **Tests.** 6 new shared tests, 19 new tRPC contract tests, and 16 new API
    integration tests. The full suite is now 300 tests.
  - **Docs.** ADR-0012, ADR index, ADR-0004 consequence, architecture, root
    README, API/mobile READMEs, and AGENTS.
- In progress:
  - None; the working tree is clean after the implementation/docs commit and
    this handoff commit.
- Prior work still in place:
  - Auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification,
    local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, hourly
    cleanup. Do not regress ADR-0008.
  - Join codes: 30-day host-only capabilities with rotation, rate limits,
    reactivation, and mobile invite/join flows (ADR-0011).
  - Pure `packages/trpc` contract, `/trpc` mount, merge-aware principal mapping,
    chunked reads, and cross-trip claim/settlement integrity checks.
  - Currency EUR-only (ADR-0006); extraction contract only; no OCR/LLM.

## Decisions and Constraints

- **Payment shares.** One or more positive EUR-cent rows in
  `receipt_payment_shares`, with composite primary key
  `(receipt_id, member_id)`. The service rejects a set that does not sum exactly
  to `receipts.total_cents`, targets a removed member, or is submitted after
  confirmation. Only the host and the receipt creator may replace the full set.
  Replacing is a delete-and-insert D1 batch.
- **Receipt creator.** `receipts.created_by_member_id` is nullable for legacy
  rows, set in the future receipt creation flow, and immutable. A null creator
  grants no creator authority. Creator resolution follows
  `principal_merges` / `merged_into_member_id`; ambiguous merge data fails
  closed to host-only.
- **Moderation setting.** `trips.claim_moderation_mode` defaults to
  `host_only`; `host_and_receipt_creator` enables creator removal. It is
  host-only to update, visible in trip detail, and applies to future actions.
  SQLite gets the column via `ALTER TABLE`, not a parent-table rebuild.
- **Self-service claims.** `claim.setOwn { itemId, claimed }` derives the
  member id from the caller's active membership. It is idempotent, requires a
  confirmed receipt, and can only affect the caller's own `(item, member)` row.
  Multiple members may claim one item.
- **Moderation.** The host can always remove any claim. The creator can remove
  claims only when the setting allows it. Moderation removes, never adds, and
  is idempotent (`removed: false` when no active claim exists). Any active host
  row has host powers; multiple hosts are allowed.
- **Claim audit.** `item_claims` is the active-state table; removal is a hard
  delete. `item_claim_events` is append-only with actions `claimed`,
  `unclaimed`, and `moderated_removed`, plus the claimant and actor. A state
  transition and its event are written in one batch; idempotent no-ops write no
  event. No read endpoint yet.
- **Settlement freeze.** Any settlement row in the trip blocks claim and
  payment-share mutations with a conflict. The settlement write/lifecycle is
  still open.
- **Confirmed-receipt gate.** Claims require `receipts.confirmed_at`; payment
  shares may only be written while unconfirmed. There is no receipt
  creation/confirmation endpoint yet, so tests seed receipt rows directly.
- **No balance/OCR work.** Do not add balance endpoints, infer `paidCents` in a
  balance path, or implement OCR in this increment. `paidCents` can now be
  derived from persisted payment shares later.
- **No remote operations.** No remote D1 migration, R2 action, deployment, or
  new dependency. Do not run `wrangler ... --remote`.

## Files

- `docs/decisions/0012-payer-shares-and-claim-moderation.md` — accepted policy.
- `docs/decisions/README.md`, `0004-debt-simplification.md` — ADR index and
  attribution consequence.
- `packages/db/src/schema.ts` — payment shares, claim events, receipt creator,
  moderation setting.
- `packages/db/drizzle/0004_receipt_payment_shares_and_claims.sql` and
  `meta/0004_snapshot.json` — migration and snapshot. The SQL was corrected after
  generation to use `ALTER TABLE` for `trips` and `receipts` (Drizzle initially
  generated a broken `trips` table rebuild); `drizzle-kit check` passes.
- `packages/db/src/queries/claims.ts` — active claims and audit transitions.
- `packages/db/src/queries/receipts.ts` — payment-share read/replace.
- `packages/db/src/queries/trips.ts` — active member ids and setting update.
- `packages/db/src/queries/integrity.ts` — settlement freeze query.
- `packages/shared/src/schemas/receipt.ts`, `trip.ts`, `schemas.test.ts` —
  contracts and tests.
- `packages/trpc/src/context.ts`, `routers/receipts.ts`, `routers/claims.ts`,
  `routers/trips.ts`, `router.ts`, `router.test.ts` — pure procedure contracts.
- `apps/api/src/trpc/services.ts` — authorization, validation, and service
  orchestration.
- `apps/api/test/receipt-claims-trpc.test.ts` — integration coverage.
- `apps/api/test/trpc-helpers.ts` — shared tRPC test helpers.
- `apps/api/README.md`, `apps/mobile/README.md`, `README.md`,
  `docs/architecture.md`, `AGENTS.md` — status, counts, and policy.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `cb0995f`.
- This session's implementation/docs commit: `b005445` —
  `feat: add payment shares and self-service claim moderation`.
- The follow-up handoff commit contains this file. Local `main` is seven commits
  ahead of `origin/main` after it.
- No remote push, production migration, R2 action, or deployment was performed.
- `.dsh/` remains ignored. `.expo/` and `.wrangler/` remain generated/ignored.

## Verification

- `bun run lint` — passed, 184 files checked (Biome).
- `bun run typecheck` — passed 5/5 workspaces (shared, db, trpc, api, mobile).
- `bun run test` — passed 300 tests:
  - 109 `bun:test` cases in `packages/shared` (6 files)
  - 34 `bun:test` cases in `packages/trpc` (2 files)
  - 115 Vitest cases in `apps/api` (10 files)
  - 42 `bun:test` cases in `apps/mobile` (10 files)
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/fairshare-web-export` — passed; no new routes were added.
- `cd packages/db && bunx drizzle-kit check` — passed.
- `cd apps/api && bunx wrangler d1 migrations apply fairshare-db --local -y` —
  applied `0004` to local D1. Wrangler printed a log-file `EPERM` warning from
  the sandbox; the migration itself executed successfully. No remote database
  was touched.
- `git diff --check` — passed before the implementation commit.
- Not run: remote migrations/deployment, Android/iOS builds or device smoke
  tests, concurrency stress tests, balance/OCR flows (not in scope).

## Open Issues / Assumptions

- **No receipt creation/review/confirmation endpoint.** Payment shares and
  claims operate on persisted receipt rows created by tests. The next slice must
  create receipts with `createdByMemberId`, items/extras, and `totalCents`, and
  add confirmation.
- **Reconciliation versus payment total.** Shares are validated against
  `receipts.total_cents`, while `splitReceipt` allocates `items + extras` and
  reports a discrepancy. Confirmation should decide whether to require
  `items + extras = total`; otherwise payment shares and allocated owed amounts
  can diverge even though each rule passes on its own.
- **Zero-total receipts.** The 1..N positive-share rule cannot represent a
  zero-total receipt. Receipt creation should reject that case or the empty
  share set needs an explicit exception.
- **Settlement freeze is read-before-write.** `hasTripSettlements` is checked
  before the claim/share write; D1 has no interactive transaction. The future
  settlement write path must not race this guard.
- **No read endpoints.** There is no `receipt.get`/claim-history endpoint and no
  mobile receipt/claim/moderation UI. Claims, payment shares, and audit events
  are only observed through tests and direct D1 reads.
- **Claim audit coverage.** Events record successful state transitions, not
  idempotent retries. There is no retention/export policy yet.
- **Multiple hosts untested.** The implementation treats every active
  `is_host = true` row as a host; tests currently cover a single host.
- **Ambiguous merge fallback is silent.** `isReceiptCreator` catches merge
  resolution errors and denies creator-only authority while hosts retain
  authority. There is no telemetry for that fallback.
- **`claimModerationMode` has no SQL check constraint.** The migration avoids
  rebuilding `trips`; shared validation and the host-only service enforce the
  two allowed values. A future safe migration can add a trigger or rebuilt
  constraint.
- **No `packages/db` runner.** DB behavior is covered through API Vitest.
- **Remote deployment.** `database_id` is a placeholder; Wrangler is not
  authenticated; no remote D1/R2 migration or deployment.

## Next Steps

1. Implement receipt creation/review/confirmation (server then mobile):
   persist items/extras/total and `createdByMemberId`, reconcile
   `items + extras = total`, require payment shares to sum exactly to the total
   before confirmation, and lock confirmed financial data.
2. Add a receipt read DTO with items, claims, payment shares, and (optionally)
   claim events, plus the mobile claim/moderation UI. Keep the current
   self-service and host/creator authorization rules.
3. Add balance endpoints/UI on top of persisted payment shares and confirmed
   claims, mapping member ids to principals with `listTripMemberPrincipals` +
   `toPrincipalContributions`. Do not infer `paidCents` from the uploader.
4. Design settlement writes and lifecycle, including how a recorded settlement
   interacts with later claim/share changes.
5. Implement OCR → parser → quality gate → vision-LLM escalation and the
   labeled-corpus evaluation harness.
6. Add account deletion, guest/account lifecycle cleanup, and merge-conflict
   resolution; then, only with explicit authorization, configure remote D1/R2,
   replace the `database_id` placeholder, apply migrations remotely, set
   `RATE_LIMIT_PEPPER`, and deploy.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` when touching the app), then this
handoff. Inspect `git status`, `git log --oneline -10`, and verify the described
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
rewritten. ADR-0012 is accepted: payment shares are positive EUR-cent rows that
must sum exactly to the receipt total; only the host/receipt creator may replace
them while the receipt is unconfirmed; claims are self-service for the caller's
own active membership; the host can always moderate; the creator can moderate
only with `host_and_receipt_creator`; the default is `host_only`; every accepted
claim/removal appends to `item_claim_events`; and any settlement freezes
claim/share mutations. Migration `0004` is applied to local D1 only. There is no
receipt creation/review/confirmation endpoint, balance endpoint, settlement
write, OCR, or mobile claim UI yet. The merge-aware query layer is implemented:
use `listTripMemberPrincipals` + `toPrincipalContributions` for balances, and
call `checkItemClaimIntegrity` / `checkSettlementIntegrity` before any claim or
settlement write. Do not deploy or run remote migrations without explicit
authorization.
