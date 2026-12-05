# Agent Session Handoff

## Goal

FairShare Receipts — the server-first receipt slice is implemented:
`receipt.create`, `receipt.get`, and `receipt.confirm`, on top of the accepted
ADR-0012 payment-share and claim model. Receipt update/correction, the mobile
receipt/claim UI, balance endpoints, settlement writes, OCR, and deployment
remain future work.

## Status

- Completed this session:
  - **Receipt contracts.** Added the strict `receipt.create` input, receipt
    detail DTO (items, active claims, payment shares, reconciliation,
    confirmation state, viewer capabilities), `receipt.get` input, and shared
    reconciliation helper. Merchant/purchase-date normalization and a signed
    cents schema support negative extras/discrepancies. The extraction
    reconciliation now reuses the same helper.
  - **Receipt DB queries.** Added `createReceiptWithItems`,
    `listReceiptItems`, `listReceiptItemClaims`, and
    `confirmReceiptIfConsistent`.
  - **Atomic confirmation.** `confirmReceiptIfConsistent` is one conditional
    `UPDATE` that checks unconfirmed state, positive total, item existence,
    `items + extras = total`, exact payment-share sum, and a settlement-free
    trip before setting `confirmed_at`. A concurrent edit or settlement affects
    zero rows instead of confirming inconsistent financial data.
  - **tRPC/API.** Added `receipt.create` (any active member),
    `receipt.get` (any active member), and `receipt.confirm` (host or receipt
    creator). The detail DTO exposes `canEdit` and `canModerateClaims` without
    leaking `imageKey` or principal ids. Confirming an already confirmed
    receipt is idempotent for an authorized caller.
  - **Tests.** Added 4 shared contract/reconciliation tests, 8 tRPC contract
    tests, and 10 API integration tests. The full suite is now 322 tests.
  - **Docs.** ADR-0012, ADR index, architecture, root README, API/mobile
    READMEs, AGENTS, and this handoff.
- In progress:
  - None; the working tree is clean after the implementation/docs commit and
    this handoff commit.
- Prior work still in place:
  - Auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification,
    local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, hourly
    cleanup. Do not regress ADR-0008.
  - Join codes: 30-day host-only capabilities with rotation, rate limits,
    reactivation, and mobile invite/join flows (ADR-0011).
  - Trip shell, merge-aware principal mapping, chunked reads, cross-trip
    integrity checks.
  - Payment shares, self-service claims, claim moderation, append-only
    `item_claim_events`, and the settlement freeze (ADR-0012).
  - Currency EUR-only (ADR-0006); extraction contract only; no OCR/LLM.

## Decisions and Constraints

- **Receipt creation.** Any active trip member may create a draft. The server
  assigns receipt/item ids, sets `createdByMemberId` to the caller's active
  membership, and assigns item sort order. Drafts require at least one item and
  a positive total. They may intentionally fail reconciliation
  (`items + extras ≠ total`) so a review screen can show the discrepancy; a
  computed total below zero is rejected.
- **Receipt read.** Any active trip member may read the detail. The DTO exposes
  items, active claims, payment shares, reconciliation, confirmation state,
  `viewerMemberId`, `canEdit`, and `canModerateClaims`; it omits `imageKey` and
  principal ids.
- **Receipt confirmation.** Only the host or receipt creator may confirm. The
  receipt must be unconfirmed, the trip must have no settlement, there must be
  at least one item, the total must be positive, `items + extras` must equal
  the total, and payment shares must sum exactly to the total.
- **Atomic gate.** Confirmation is a single conditional `UPDATE`; a read-check-
  write would race because D1 has no interactive transaction. Do not split the
  confirmation conditions across separate reads/writes.
- **Idempotence.** An authorized caller confirming an already confirmed receipt
  receives the current detail with no error. Unauthorized callers still get
  `forbidden`.
- **Lock after confirmation.** Payment-share replacement returns a conflict and
  the detail advertises `canEdit = false`. A receipt update/correction endpoint
  is not implemented yet.
- **No new migration.** The existing `receipts`, `receipt_items`,
  `receipt_payment_shares`, and `settlements` schema supports this slice.
  Migration `0004` remains the latest, applied to local D1 only.
- **No zero-total receipts.** The 1..N positive payment-share model cannot
  represent a zero-total receipt; creation rejects it. Revisit if free/fully
  discounted receipts become a real case.
- **No mobile/balance/OCR work.** Do not add mobile receipt/claim screens,
  balance endpoints, settlement writes, OCR, or deployment in this increment.
- **No remote operations.** No remote D1 migration, R2 action, deployment, or
  new dependency. Do not run `wrangler ... --remote`.

## Files

- `docs/decisions/0012-payer-shares-and-claim-moderation.md` — receipt
  create/get/confirm policy and atomic gate.
- `docs/decisions/README.md` — ADR index now includes the receipt slice.
- `docs/architecture.md` — snapshot, API surface, receipt data flow,
  persistence, and open issues.
- `packages/shared/src/schemas/common.ts` — `signedCentsSchema`.
- `packages/shared/src/schemas/receipt.ts` — merchant/purchase-date schemas,
  receipt item/create/detail/claim contracts, `reconcileReceiptAmounts`, and
  shared receipt types.
- `packages/shared/src/schemas/schemas.test.ts` — receipt contract and
  reconciliation tests.
- `packages/db/src/queries/receipts.ts` — item reads, receipt/item creation,
  and `confirmReceiptIfConsistent`.
- `packages/db/src/queries/claims.ts` — `listReceiptItemClaims`.
- `packages/trpc/src/context.ts`, `routers/receipts.ts`, `router.test.ts` —
  receipt procedure contracts and tests.
- `apps/api/src/trpc/services.ts` — receipt create/get/confirm orchestration,
  authorization, DTO assembly, and failure classification.
- `apps/api/test/receipts-trpc.test.ts` — receipt integration coverage.
- `README.md`, `apps/api/README.md`, `apps/mobile/README.md`, `AGENTS.md` —
  status, counts, routes, and policy.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `cb0995f`.
- This session's implementation/docs commit: `7a67257` —
  `feat: add receipt creation and confirmation`.
- The follow-up handoff commit contains this file. Local `main` is nine commits
  ahead of `origin/main` after it.
- No remote push, production migration, R2 action, or deployment was performed.
- `.dsh/` remains ignored. `.expo/` and `.wrangler/` remain generated/ignored.

## Verification

- `bun run lint` — passed, 185 files checked (Biome).
- `bun run typecheck` — passed 5/5 workspaces (shared, db, trpc, api, mobile).
- `bun run test` — passed 322 tests:
  - 113 `bun:test` cases in `packages/shared` (6 files)
  - 42 `bun:test` cases in `packages/trpc` (2 files)
  - 125 Vitest cases in `apps/api` (11 files)
  - 42 `bun:test` cases in `apps/mobile` (10 files)
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/fairshare-web-export` — passed; no new mobile routes.
- `cd packages/db && bunx drizzle-kit check` — passed; no schema change.
- `bunx wrangler d1 migrations apply fairshare-db --local` was not needed; `0004` is the latest migration and remains applied to local D1 only.
- `git diff --check` — passed before the implementation commit.
- Not run: remote migrations/deployment, Android/iOS builds or device smoke
  tests, concurrency stress tests, balance/OCR flows (not in scope).

## Open Issues / Assumptions

- **No receipt update/correction endpoint.** A draft that fails reconciliation
  cannot be repaired through the API; it can only be re-created. This is the
  most important follow-up.
- **No receipt list endpoint.** The UI can read one receipt if it already knows
  the id; trip-level listing is still missing.
- **Zero-total receipts are rejected** by `receipt.create`. A free/fully
  discounted receipt needs an explicit empty-share policy first.
- **Confirmation is not stress-tested for concurrency.** The SQL is atomic and
  the tests cover mismatched shares, mismatched totals, no items, settlement
  state, and successful confirmation, but no parallel writers are exercised.
- **Receipt detail loads items, claims, and shares sequentially.** That is four
  or more D1 queries per get/confirm (including creator resolution). Optimize
  only if latency matters.
- **No mobile receipt/claim UI.** The existing mobile app remains auth + trip
  screens only.
- **No claim-history read endpoint.** `item_claim_events` is write-only for now.
- **No image upload/R2, balance, settlement write, or OCR path.**
- **`packages/db` still has no dedicated test runner.** Query behavior is
  covered through API Vitest.
- **Remote deployment.** `database_id` is a placeholder; Wrangler is not
  authenticated; no remote D1/R2 migration or deployment.

## Next Steps

1. Add `receipt.update` for unconfirmed receipts with safe item replacement
   (a conditional receipt update plus conditional item delete/insert, so a
   concurrent confirmation cannot cascade-delete claims) and a
   `receipt.list`/trip receipt summary. Then build the mobile receipt review
   screen.
2. Wire the existing payment-share, self-claim, and moderation procedures into
   the mobile receipt detail, using `canEdit`/`canModerateClaims` for display.
3. Add balance endpoints/UI on top of persisted payment shares and confirmed
   claims, mapping member ids to principals with `listTripMemberPrincipals` +
   `toPrincipalContributions`.
4. Design settlement writes and lifecycle, including how a recorded settlement
   interacts with receipt confirmation and later claim/share changes.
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
rewritten. ADR-0012 is accepted: receipt drafts are created by any active
member with `createdByMemberId`; drafts may not reconcile, but
`receipt.confirm` requires an unconfirmed, settlement-free trip, a positive
total, at least one item, `items + extras = total`, exact payment shares, and
host/receipt-creator authority. Confirmation is one conditional UPDATE; do not
replace it with read-check-write. Confirmed receipts lock payment-share edits
and advertise `canEdit = false`. Payment shares are positive EUR-cent rows that
must sum exactly to the total; claims are self-service for the caller's own
active membership; the host can always moderate; the creator can moderate only
with `host_and_receipt_creator`; the default is `host_only`; every accepted
claim/removal appends to `item_claim_events`. There is no receipt
update/correction or list endpoint, mobile receipt UI, balance endpoint,
settlement write, or OCR yet. Migration `0004` is the latest and is applied to
local D1 only. The merge-aware query layer is implemented: use
`listTripMemberPrincipals` + `toPrincipalContributions` for balances, and call
`checkItemClaimIntegrity` / `checkSettlementIntegrity` before any claim or
settlement write. Do not deploy or run remote migrations without explicit
authorization.
