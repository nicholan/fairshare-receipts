# Agent Session Handoff

## Goal

FairShare Receipts — the manual receipt loop, trip balances, settlement
recording, member management, and quick-split history are implemented. ADR-0013
(offline placeholders, generic-code claiming, host approval, recovery/merge,
rename, item assignment), ADR-0015 (concurrent guest device links,
member-scoped recovery, durable session revocation), and ADR-0016 (settlement
ledger, applied balances, host-only voids, retired freeze) are complete. The
server-side Google Vision OCR upload/processing slice (ADR-0017) is implemented
and has a successful live smoke using a synthetic receipt. The deterministic
receipt parser/review draft and guarded scan attachment (ADR-0018) are also
implemented. The mobile capture and review-prefill flow (ADR-0019) is
implemented. The quality gate, labeled-corpus evaluation, LLM escalation,
account lifecycle cleanup, and deployment remain future work.

## Status

- Completed this session:
  - **Mobile receipt capture and review prefill (2026-12-15, ADR-0019).**
    Added the modal `/receipt/scan` route and a `Scan receipt` entry point on
    the trip receipt list. The route uses `expo-image-picker` and
    `expo-image-manipulator` (SDK 58-compatible versions installed with
    `bunx expo install`), requests native camera/library permissions, and
    configures photo/camera permission copy in `app.json` with the unnecessary
    Android microphone permission disabled. It prepares a JPEG at a 2,400-pixel
    maximum edge with compression `0.85`, decodes the base64 result without
    relying on `atob`, and uploads the raw bytes through `authorizedFetch`. The
    screen shows prepare/upload/read phases, offers OCR retry and manual-entry
    fallback that retains the uploaded `scanId`, and routes to the existing
    receipt editor after success. The editor loads read-only `scan.parse`,
    prefills through the review-draft mapper, displays deduplicated review
    issues, hides the form until prefill settles, allows manual entry if
    prefill fails, and includes `scanId` only when creating the receipt. The
    review draft remains non-authoritative and no receipt is auto-created.
    Added 9 mobile helper tests (suite now 496), two Expo dependencies, and no
    server contract or migration change. Web export passes; native device smoke
    for picker permissions, HEIC/large photos, failures, and prefill rendering
    has not been run.
  - **Deterministic receipt review drafts and scan attachment (2026-12-15,
    ADR-0018).** Added a pure shared parser for OCR observations, including
    geometry-first line reconstruction with a word-order fallback, normalized
    English/Finnish/Swedish total/tax/tip/service/discount labels, integer-cent
    amount parsing, explicit dates, currency-evidence issues, item quantities
    with exact-integer unit-price derivation only, and reconciliation issues.
    Added the non-authoritative `ReceiptReviewDraft` contract with stable issue
    codes, read-only owner-only `scan.parse`, and optional `receipt.create`
    `scanId` attachment backed by a guarded D1 batch that sets
    `receipts.image_key` and `receipt_scans.receipt_id`. Receipt DTOs still omit
    image keys. Added 14 shared, 2 router, and 3 API tests (19 new; suite now
    487). No new dependency or migration; migration `0010` remains the latest.
    The parser is intentionally limited to common receipt layouts and has only
    synthetic fixtures; no real corpus has been evaluated.
  - **Receipt scan upload and Google Vision OCR (2026-12-15, ADR-0017).**
    Added the shared OCR observation contract (`packages/shared/src/schemas/ocr.ts`),
    migration `0010` with `receipt_scans`, the authenticated raw-image REST
    upload (`POST /trips/:tripId/receipt-scans`), private R2 storage, and the
    `scan.process` tRPC mutation. The API claims scans before calling Google
    Vision `DOCUMENT_TEXT_DETECTION`, stores raw and normalized observations in
    R2, caches successful results, records sanitized failures, and rate-limits
    uploads and provider calls separately. Added Google Vision mapping and image
    header validation plus fake-provider API tests. Added 7 shared, 2 router,
    and 15 API tests (24 new; suite now 468). No new runtime dependency.
    After billing was enabled, the live smoke with a generated synthetic receipt
    succeeded (one page, nine words) after exposing that Vision can omit
    `word.text` and provide characters through `symbols`, with detected breaks
    on symbols; the adapter now derives word text/break hints from symbols and a
    fixture covers that shape. Parser, mobile capture UI, receipt attachment,
    quality gate, corpus, and LLM escalation are deliberately not part of this
    slice.
  - **Settlement ledger (2026-12-08, ADR-0016).** Added `settlement.record`
    (host or payer; active distinct principals; partial payments capped by both
    outstanding net positions) and host-only `settlement.void` (soft void,
    idempotent). `balance.getTrip` nets non-voided rows into principal positions,
    returns newest-first history (capped at 200 with `settlementsTruncated`), and
    replaces `settlementsRecorded`. Retired the ADR-0012 freeze: receipt
    confirmation, draft replacement, claims, and payment shares now work after a
    settlement. Migration `0009` adds `created_by_member_id`, `voided_at`, and
    `voided_by_member_id`. Mobile Balances records suggested transfers and lets
    the host void one (including a web `window.confirm` fallback). Added 7
    shared, 5 router, 7 API integration, and 5 mobile helper tests (24 new);
    the old freeze tests now assert the ledger behavior. No new dependency.
  - **Session close-out (2026-12-08).** Device smoke passed for concurrent guest
    device linking, guest-account merging, placeholder recovery/merge, and
    session revocation. Fixed single-device sign-out by making remote
    revocation durable through migration `0008`; all ADR-0013/0015 work is
    complete. Settlement writes were the next milestone and are now complete
    (ADR-0016).
  - **Receipt loop (2026-12-07).** Added `receipt.list` and `receipt.update`
    contracts, guarded D1 queries, services, routers, and tests. The mobile app
    now lists a trip's receipts, creates and edits drafts with shared-contract
    validation, shows reconciliation, records a single payer, confirms, and
    toggles/moderates claims. `receipt.update` is one guarded D1 batch; a total
    change clears payment shares. Added 3 shared contract tests, 9 router tests,
    6 API integration tests, and 7 mobile draft tests (25 new tests total).
    Web and Android smoke tests on 2026-12-07 passed: receipt creation,
    add/remove items, payer selection, claims and host/member claim removal,
    claimant display, multiple receipts per trip, input validation, and the
    modal width fix.
  - **Split-payment entry (2026-12-07).** The receipt review screen now has a
    per-member amount field, a “Full” single-payer shortcut, a live allocated
    total, and client-side exact-sum validation before calling
    `receipt.setPaymentShares`. Added 5 mobile helper tests for share draft
    parsing/allocation. Settlements are next.
  - **Trip balances (2026-12-07).** Added `balance.getTrip` (any active trip
    member) and the trip balance screen. Only confirmed receipts contribute:
    each is split with `splitReceipt`, paid amounts come from payment shares,
    paid/owed amounts are mapped to effective principals, and
    `buildBalances`/`simplifyDebts` produce net positions and suggested
    transfers. The response keys principals by a representative member id,
    reports the unclaimed bucket separately, and flags recorded settlements
    without applying them. Added 2 shared contract tests, 2 router tests, and 5
    API integration tests.
  - **Member rename and member-management design (2026-12-07).** Added
    `trip.renameMember` (host can rename any active member; a member can rename
    themself) with shared contracts, DB query, API tests, and inline trip UI.
    Wrote ADR-0013 for placeholder members, host-approved and per-member
    invitation linking, guest-only recovery, post-confirmation item assignment,
    and the local quick-split calculator. Added 2 shared, 2 router, and 3 API
    integration tests.
  - **Member management backend and host UI (2026-12-07).** Migration `0005`
    adds `trip_members.placeholder`, `member_invites`, `member_link_requests`,
    and `member_link_events`. Added host placeholder creation, hashed single-use
    invite tokens, invite-token join with principal reassignment/row merge,
    generic-code link requests with host approval/denial, host-only guest
    recovery linking, `claim.assign`, `isPlaceholder` in trip DTOs, and the
    member-link audit. Mobile has add-member, invite generation, link-request
    approval, and invite-code join. Follow-up smoke feedback: personal invites
    are now six-character unambiguous codes with a 10-minute expiry, the host
    invite card has a native Share action, and Join uses two expanding cards —
    trip code (with display name) and personal invite (no name). Member
    management moved to a dedicated `/trip/[tripId]/members` page, and balances
    to `/trip/[tripId]/balances`, with Receipts / Balances / Members bottom tabs (tab switches use
    `router.replace`, so back always returns to the trips list);
    the trip page keeps receipts. Tests:
    4 shared contract, 6 router, and 5 API integration cases.
  - **Item assignment and quick split (2026-12-07).** Confirmed receipts now
    expose a host/enabled-creator assignment panel backed by `claim.assign`,
    including placeholders. Added the local-first Quick receipt calculator
    (people, items, per-item assignments, tax/tip, unclaimed bucket, per-person
    totals) with 4 mobile calculation tests.
  - **Quick split history and global tabs (2026-12-07, ADR-0014).** Migration
    `0006` adds `quick_splits`; `quickSplit.save` recomputes and stores an
    account-scoped snapshot, `quickSplit.list` returns the newest 50,
    `quickSplit.get` returns the full receipt/items/claims detail, and the
    guest→account merge moves ownership. The bottom navigation is now Quick
    receipt / Trips / Account; the Home screen is the Account tab and shows
    saved quick splits. The calculator now takes an optional split name,
    merchant, and purchase date; the Account history opens a read-only detail
    screen with item claimant names and per-person totals. Added 3 shared,
    2 router, and 4 API integration tests (including a guest-merge ownership
    test).
  - **Session management and cleanup (2026-12-08).** Added `/auth/sessions`,
    `/auth/sessions/revoke`, and `/auth/sessions/revoke-others`, with an Account
    Devices card, per-session revocation, and sign-out-others. Guest device
    tokens now have a per-principal creation limit and are deleted when used or
    expired by the scheduled cleanup. Remote revocation is durable via
    `sessions.revoked_remotely`; `/auth/exchange` refuses to resurrect a
    remotely revoked Supabase session, and the mobile client revalidates on
    foreground. Added 3 API and 2 shared session tests.
  - **Guest device links and recovery (2026-12-08, ADR-0015).** Added migration
    `0007` (`guest_device_tokens`) and one-time full-account guest device tokens
    (`/auth/guest-device-token`, `/auth/guest-device-link`) that create a second
    concurrent local session for the same guest principal. The Account tab can
    create/share the token and `/auth/link-device` redeems it. Member invites now
    target claimed guest members too; redemption re-links the member to a new
    guest principal (trip-scoped replacement), with account/host members
    excluded. The Members page exposes recovery invites for claimed guests and a
    host placeholder-merge action. The join placeholder selector is hidden when
    empty. Added 3 API, 2 shared, and 2 API recovery/merge tests.
  - **ADR-0013 completion (2026-12-08).** Added `trip.getJoinPreview`
    (normalized code, per-IP/per-code limits, unclaimed placeholders only) and
    the join-screen placeholder selector; choosing one sends `linkMemberId` and
    creates the existing pending host-approval request. Added host-only
    `trip.listRecoveryCandidates` (active non-host guest sources and
    non-placeholder targets) and the Members-page recovery-link flow with a
    destructive-action confirmation. Added 2 shared, 3 router, and 2 API tests.
  - **Signed-out gate and home cleanup (2026-12-07).** Hiding the native
    tab bar when no guest/account session exists; a root route guard redirects
    protected deep links to Home while allowing `/auth/sign-in`,
    `/auth/callback`, and `/auth/captcha`. Removed the "Trips are ready" card.
    Added 2 mobile route-guard tests.
  - **Android debug build (2026-12-07).** `bun run build:android` now builds
    `arm64-v8a` only (`-PreactNativeArchitectures=arm64-v8a`) and runs Gradle
    with `--stacktrace`; the mobile README documents the ABI choice, Expo CLI
    58's clean-by-default `prebuild`, and the recovery for a failed packaging
    step. The reported failure was a transient AGP 9.2.1 `packageDebug`
    failure that left a signed but incomplete APK (missing three native
    libraries and `META-INF/.../app-metadata.properties`); a clean rebuild
    succeeded.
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
    `items + extras = total`, and the exact payment-share sum (the original
    settlement-free condition was retired by ADR-0016) before setting
    `confirmed_at`. A concurrent edit affects zero rows instead of confirming
    inconsistent financial data.
  - **tRPC/API.** Added `receipt.create` (any active member),
    `receipt.get` (any active member), and `receipt.confirm` (host or receipt
    creator). The detail DTO exposes `canEdit` and `canModerateClaims` without
    leaking `imageKey` or principal ids. Confirming an already confirmed
    receipt is idempotent for an authorized caller.
  - **Tests.** Added 4 shared contract/reconciliation tests, 8 tRPC contract
    tests, and 10 API integration tests. The suite was 322 tests at that
    point; see Verification for current counts.
  - **Docs.** ADR-0012, ADR index, architecture, root README, API/mobile
    READMEs, AGENTS, and this handoff.
- In progress:
  - None. The ADR-0019 mobile capture/review-prefill changes are committed and
    the working tree is clean after the handoff commit. The ADR-0017 OCR
    slice's synthetic-receipt live smoke succeeds; no real-receipt corpus has
    been evaluated. The native capture flow has passed a web export but not a
    device smoke.
- Prior work still in place:
  - Auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS verification,
    local hashed sessions, guest upgrade/merge, CORS, D1 rate limits, hourly
    cleanup. Do not regress ADR-0008.
  - Join codes: 30-day host-only capabilities with rotation, rate limits,
    reactivation, and mobile invite/join flows (ADR-0011).
  - Trip shell, merge-aware principal mapping, chunked reads, cross-trip
    integrity checks.
  - Payment shares, self-service claims, claim moderation, append-only
    `item_claim_events`, and the applied settlement ledger with host-only soft
    voids (ADR-0012 as amended by ADR-0016).
  - Currency EUR-only (ADR-0006); shared OCR observations, private scan
    upload/storage, the Google Vision adapter, deterministic parser/review
    drafts, guarded scan attachment, and mobile capture/review prefill are
    implemented; quality gate, evaluation corpus, and LLM escalation remain.

## Decisions and Constraints

- **Settlements (ADR-0016).** Rows are append-only facts about money transferred
  outside the app; never edit or delete one. `settlement.record` is allowed for
  the host or the payer, requires both members active in the trip and resolving
  to different effective principals, and accepts a positive EUR-cent amount no
  greater than either the payer's outstanding net debt or the payee's
  outstanding net credit. Partial payments are allowed. Recording is a
  read-check-write: D1 cannot express receipt splits in a conditional insert, so
  concurrent writers can overpay into a credit; keep that caveat documented.
  Corrections are host-only `settlement.void` (idempotent, preserves the row and
  original void metadata). Balances net non-voided rows after receipt-derived
  paid/owed, then simplify debts; settlement deltas sum to zero, so the
  unclaimed bucket and total net are conserved. Do not reintroduce the ADR-0012
  freeze.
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
  receipt must be unconfirmed, there must be at least one item, the total must
  be positive, `items + extras` must equal the total, and payment shares must
  sum exactly to the total. A recorded settlement does not block confirmation.
- **Atomic gate.** Confirmation is a single conditional `UPDATE`; a read-check-
  write would race because D1 has no interactive transaction. Do not split the
  confirmation conditions across separate reads/writes.
- **Idempotence.** An authorized caller confirming an already confirmed receipt
  receives the current detail with no error. Unauthorized callers still get
  `forbidden`.
- **Lock after confirmation.** Payment-share replacement returns a conflict and
  the detail advertises `canEdit = false`; `receipt.update` rejects a confirmed
  receipt. Draft replacement is one guarded D1 batch (header update, item
  delete, guarded item insert), and a total change clears payment shares.
- **OCR upload and Google Vision (ADR-0017).** The upload route is a narrow
  binary REST exception to the tRPC domain transport. It requires active trip
  membership, caps the body at 8 MiB, checks content type + magic bytes +
  header dimensions (max 6,000 px edge), and writes to R2 under a
  server-generated `receipt-scans/<scanId>/` key before inserting the scan.
  Uploads and provider calls each have a 20/hour per-principal limiter. Only
  the uploader's effective principal may call `scan.process`; a conditional
  claim prevents duplicate provider calls, and a cached success does not consume
  the processing limit. The OCR request sends exactly one
  `DOCUMENT_TEXT_DETECTION` feature and no language hints. Raw provider
  responses and normalized observations stay in private R2; D1 stores keys,
  status, and safe metadata. Provider keys, image bytes, OCR text, and outbound
  URLs must never be logged.
- **Deterministic parser, review drafts, and scan attachment (ADR-0018).**
  The parser is pure in `packages/shared` and consumes only normalized
  observations. Geometry-first line reconstruction falls back to word order
  with `missing_geometry`; label matching covers English/Finnish/Swedish
  summary terms; amounts use `parseAmountToCents` (no floating-point money); ISO
  and dotted day-first dates are explicit and slash/multiple dates are
  ambiguous; quantity-derived unit prices exist only when the line total
  divides exactly into integer cents. Currency is never guessed or converted;
  unsupported or missing evidence emits an issue. `ReceiptReviewDraft` is
  non-authoritative prefill with nullable fields and stable issue codes; the
  complete-only `receiptExtractionSchema` and financial receipt validation are
  unchanged. `scan.parse` is a read-only uploader-only query over a succeeded
  scan's stored observations and never calls the provider or spends the OCR
  rate limit. `receipt.create` accepts optional `scanId`: the scan must be in
  the same trip, owned by the caller's effective principal, unattached, and not
  `processing`; uploaded, failed, and succeeded scans are allowed. The guarded
  D1 batch sets `receipts.image_key` and `receipt_scans.receipt_id` atomically
  and rejects reuse; receipt DTOs still omit image keys. Parser coverage is
  limited to common layouts; evaluate against a corpus before trusting it.
- **Mobile capture and review prefill (ADR-0019).** The `/receipt/scan` modal
  uses Expo `ImagePicker`/`ImageManipulator` with native permission copy in
  `app.json` and no Android microphone permission. Images are JPEG-encoded to a
  2,400-pixel maximum edge at compression `0.85`, base64-decoded in JS, and
  uploaded as raw bytes through `authorizedFetch`; the server still owns image
  validation, ownership, OCR, and rate limits. The client never calls the OCR
  provider or handles raw observations. Successful OCR passes `scanId` to the
  existing `receipt/new` editor, which loads `scan.parse`, maps nullable review
  fields to blank inputs, shows issue copy, and includes `scanId` on create.
  Failed processing offers OCR retry and manual entry with the uploaded scan
  retained. No receipt is auto-created; the review draft remains
  non-authoritative. Added `expo-image-picker`/`expo-image-manipulator` native
  dependencies, so a dev/native rebuild is required; no server contract or
  migration changed. Local preview only; no image download or retention cleanup.
- **Latest migration.** `0010_receipt_scans` adds the private scan table;
  `0000`–`0010` are applied to local D1 only. ADR-0018 and ADR-0019 needed no
  schema migration. No remote migration has been run.
- **No zero-total receipts.** The 1..N positive payment-share model cannot
  represent a zero-total receipt; creation rejects it. Revisit if free/fully
  discounted receipts become a real case.
- **Later scope.** Receipt, claim, balance, membership, quick-split, settlement,
  private scan-upload/OCR, deterministic parser/review-draft, scan attachment,
  and mobile capture/review-prefill surfaces exist. The quality gate, labeled
  corpus/evaluation, LLM escalation, native capture device smoke, account
  lifecycle cleanup, guest-merge conflict resolution, and deployment remain;
  deployment requires explicit authorization.
- **No remote operations.** No remote D1 migration, R2 action, or deployment.
  Do not run `wrangler ... --remote`. The two Expo-native dependencies added in
  ADR-0019 require a native rebuild; web export is not a device check.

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
- `apps/mobile/package.json` — `build:android` limits the debug APK to
  `arm64-v8a` and passes `--stacktrace` to Gradle.
- `apps/mobile/README.md`, `README.md` — ABI scope, clean-rebuild behavior, and
  failed-packaging recovery.
- `packages/shared/src/schemas/receipt.ts`, `schemas.test.ts` — draft, update,
  list, and summary contracts and tests.
- `packages/db/src/queries/receipts.ts` — receipt list summaries and the
  guarded draft-replacement batch.
- `packages/trpc/src/context.ts`, `routers/receipts.ts`, `router.test.ts` —
  `receipt.list`/`receipt.update` ports, procedures, and tests.
- `apps/api/src/trpc/services.ts`, `test/receipts-trpc.test.ts` — list/update
  orchestration, authorization, race classification, and integration tests.
- `apps/mobile/src/receipts/draft.ts`, `draft.test.ts` — editor state, shared
  validation, money parsing, and live-total helpers.
- `apps/mobile/src/app/receipt/new.tsx`, `receipt/[receiptId].tsx`,
  `_layout.tsx`, `trip/[tripId].tsx` — create/edit, review, confirm,
  split-payment share entry, claims/moderation, and trip receipt summaries.
- `packages/shared/src/schemas/balance.ts`, `schemas.test.ts` — trip balance
  contracts and tests.
- `packages/db/src/queries/receipts.ts` — `listConfirmedReceiptsForTrip` for
  the balance calculation.
- `packages/trpc/src/context.ts`, `routers/balance.ts`, `router.test.ts` —
  balance port, `balance.getTrip`, and router tests.
- `apps/api/src/trpc/balance.ts`, `test/balances-trpc.test.ts` — confirmed-only
  balance computation, principal mapping, and integration tests.
- `apps/mobile/src/app/trip/[tripId]/balances.tsx`, `_layout.tsx`, `trip/[tripId].tsx` —
  net positions, suggested transfers, unclaimed bucket, and the Balances tab.
- `packages/shared/src/schemas/trip.ts`, `schemas.test.ts` — member rename
  contracts and tests.
- `packages/db/src/queries/trips.ts` — `renameTripMember` (active/non-merged).
- `packages/trpc/src/context.ts`, `routers/trips.ts`, `router.test.ts` —
  rename port, procedure, and router tests.
- `apps/api/src/trpc/services.ts`, `test/member-rename-trpc.test.ts` — rename
  authorization and integration tests.
- `apps/mobile/src/app/trip/[tripId].tsx` — inline host/self rename UI.
- `docs/decisions/0013-placeholder-members-linking-and-assignment.md` and its
  index entry — accepted member-management design.
- `packages/db/drizzle/0005_member_management.sql`, `src/schema.ts`,
  `src/queries/members.ts` — placeholder flag, invites, link requests/events,
  link/merge queries.
- `packages/shared/src/schemas/trip.ts`, `schemas.test.ts` — member-management
  contracts and tests.
- `packages/trpc/src/context.ts`, `routers/trips.ts`, `routers/claims.ts`,
  `router.test.ts` — member-management ports, procedures, and tests.
- `apps/api/src/trpc/services.ts`, `test/member-management-trpc.test.ts` —
  placeholder/invite/link/assignment orchestration and integration tests.
- `apps/mobile/src/app/trip/[tripId].tsx` — trip overview (receipts and
  balances) with the Receipts/Balances/Members bottom tab.
- `apps/mobile/src/app/trip/[tripId]/members.tsx` — member list, add member,
  personal invites, link approvals, join-code invite, and rename.
- `packages/db/drizzle/0007_guest_device_tokens.sql`, `src/queries/guest-device-tokens.ts` — concurrent guest sessions and one-time tokens.
- `packages/db/drizzle/0008_session_remote_revocation.sql` — durable remote
  session revocation (`sessions.revoked_remotely`).
- `apps/api/src/routes/auth.ts`, `src/auth/session.ts` — guest device-token create/redeem and nullable Supabase session id.
- `apps/mobile/src/app/auth/link-device.tsx`, `src/auth/api.ts`, `src/auth/auth-context.tsx` — device-link redemption UI/API/client state.
- `apps/mobile/src/app/(tabs)/index.tsx` — guest device-link creation and sharing.
- `apps/mobile/src/components/trip-tab-bar.tsx` — Receipts/Balances/Members bottom navigation.
- `apps/mobile/src/components/app-tabs.tsx` — hides the native tab bar while
  signed out.
- `apps/mobile/src/auth/route-guard.tsx`, `public-paths.ts`, `route-guard.test.ts`
  — signed-out redirect guard and allowlist.
- `apps/mobile/src/app/(tabs)/index.tsx` — removed the "Trips are ready" card.
- `apps/mobile/src/app/receipt/[receiptId].tsx` — host/enabled-creator item
  assignment panel.
- `apps/mobile/src/app/(tabs)/quick-split.tsx`, `src/quick-split/calc.ts` and
  test — local-first Quick receipt calculator with optional save.
- `apps/mobile/src/app/(tabs)/index.tsx`, `src/app/quick-split/[splitId].tsx`
  — Account history and read-only saved receipt detail.
- `apps/mobile/src/components/app-tabs.tsx` — Quick receipt / Trips / Account
  tabs; `assets/images/tabIcons/{receipt,account}*.png`.
- `packages/db/drizzle/0006_quick_splits.sql`, `src/queries/quick-splits.ts`,
  `src/schema.ts`, `src/queries/identity.ts` — snapshot persistence and guest
  merge ownership.
- `packages/shared/src/schemas/quick-split.ts` — save/list contracts;
  `packages/trpc/src/routers/quick-split.ts`; `apps/api/test/quick-splits-trpc.test.ts`.
- `docs/decisions/0014-quick-split-history.md` — ADR for optional history.
- `apps/mobile/src/app/trip/join.tsx` — two-card join (trip code with name;
  personal invite without).
- `docs/decisions/0016-settlement-ledger-and-voids.md` and the ADR index —
  accepted settlement ledger, authority, cap, void, and freeze-retirement
  decision.
- `packages/shared/src/schemas/settlement.ts`, `schemas/balance.ts`,
  `debts.ts` — record/void/history contracts, balance DTO changes, and the
  principal-keyed `applySettlements` netting helper.
- `packages/db/src/schema.ts`, `drizzle/0009_settlement_ledger.sql`,
  `src/queries/settlements.ts` — recorder/void audit columns and ledger
  create/list/get/void queries.
- `packages/trpc/src/context.ts`, `routers/settlements.ts`, `router.ts`,
  `router.test.ts` — `settlement.record`/`void` ports, procedures, and tests.
- `apps/api/src/trpc/services.ts`, `src/trpc/balance.ts`,
  `test/settlements-trpc.test.ts`, `test/balances-trpc.test.ts` — record/void
  orchestration, authorization/cap, settlement netting/history, and tests.
- `apps/api/src/trpc/services.ts`, `packages/db/src/queries/receipts.ts`,
  `src/queries/integrity.ts`, receipt/claim tests — retired settlement freeze
  guards and rewritten tests.
- `apps/mobile/src/app/trip/[tripId]/balances.tsx`,
  `src/settlements/payment.ts` — record-payment form, history, host void, web
  confirmation fallback, and helper tests.
- `packages/shared/src/schemas/ocr.ts`, `ocr.test.ts` — provider-neutral OCR
  observations and scan-process result contracts.
- `packages/db/drizzle/0010_receipt_scans.sql`, `src/schema.ts`,
  `src/queries/scans.ts` — private scan metadata and conditional status
  transitions.
- `apps/api/src/routes/receipt-scans.ts`, `src/http/image.ts`,
  `src/extract/scan-storage.ts` — authenticated raw-image upload, image header
  validation, and private R2 key layout.
- `apps/api/src/extract/ocr/provider.ts`, `google-vision.ts` — OCR provider
  interface/error taxonomy and Google Vision `DOCUMENT_TEXT_DETECTION` adapter.
- `apps/api/src/trpc/services.ts`, `src/trpc/mount.ts`, `src/app.ts`,
  `src/types.ts`, `src/http/rate-limit.ts` — scan processing, provider/R2
  wiring, `GOOGLE_VISION_API_KEY` binding, and upload/process limits.
- `packages/trpc/src/routers/scans.ts`, `src/router.ts`, `src/context.ts`,
  `src/index.ts` — `scan.process` contract and port.
- `apps/api/test/google-vision.test.ts`, `image-inspection.test.ts`,
  `receipt-scans.test.ts`; `packages/trpc/src/router.test.ts` — fixture/fake
  provider OCR coverage.
- `docs/decisions/0017-server-side-google-vision-ocr-upload.md` and the ADR
  index — accepted upload/OCR decision.
- `packages/shared/src/schemas/review.ts`, `review.test.ts`,
  `src/parsing/lines.ts`, `src/parsing/receipt.ts`, `receipt.test.ts` —
  non-authoritative review-draft/scan-parse contracts and deterministic parser.
- `packages/shared/src/schemas/receipt.ts`, `src/parsing/index.ts` — optional
  `scanId` on receipt creation and parser exports.
- `packages/db/src/queries/receipts.ts` — guarded receipt-from-scan insertion
  and scan link.
- `packages/trpc/src/routers/scans.ts`, `routers/receipts.ts`, `context.ts`,
  `index.ts` — `scan.parse` query, receipt scan-conflict result, and parser port.
- `apps/api/src/trpc/services.ts` — parser orchestration and scan attachment
  ownership/creation checks; `apps/api/test/receipt-scans.test.ts` covers parse
  and attachment behavior.
- `docs/decisions/0018-receipt-review-draft-and-scan-attachment.md` and the ADR
  index — accepted parser/review-draft/attachment decision.
- `apps/mobile/src/app/receipt/scan.tsx` — capture/library picker, image
  preparation, upload, OCR progress/retry, manual fallback, and editor handoff.
- `apps/mobile/src/app/receipt/new.tsx`, `src/app/trip/[tripId].tsx`,
  `src/app/_layout.tsx` — scan route registration, Scan receipt entry point,
  `scan.parse` prefill/issues, and `scanId` create attachment.
- `apps/mobile/src/receipts/review.ts`, `scan.ts` plus tests — review-draft
  mapping, issue copy, base64 decode, raw upload request, and scan error copy.
- `apps/mobile/app.json`, `package.json`, `bun.lock` — image picker/manipulator
  dependencies and permission plugin configuration.
- `apps/mobile/README.md` — capture flow, native rebuild, and test scope notes.
- `docs/decisions/0019-mobile-receipt-capture-and-review-prefill.md` and the ADR
  index — accepted mobile capture/prefill decision.
- `.agent/HANDOFF.md` — this file.

## Git State

- Branch `main`; `origin/main` is at `d0d501d`, and the branch is twelve
  commits ahead. The OCR slice, ADR-0018, and Phase 2A work are committed
  (`e46bcfe`, `b624158`, `7cbfa22`, `2ecf0a0`, `a0c99ff`, `fa2b082`,
  `5a404d4`, `fc40e03`). Phase 2B is committed in `779de48` (ADR-0019),
  `25b2d6d` (mobile capture/prefill implementation), and `e72e48d` (docs and
  agent guidance), plus the handoff commits. No push was made.
- The working tree is clean after the handoff commit. The mobile capture
  screen, upload/parser prefill helpers, receipt editor integration, trip entry
  point, native dependencies/config, mobile tests, ADR and docs are committed.
  No migration was added; migration `0010` remains the latest. The Phase 2A
  parser/review-draft/scan-attachment work is committed and unchanged.
- No remote push, production migration, remote R2 action, or deployment was
  performed. Migration `0010` was applied to local D1 only.
- `.dsh/` remains ignored. `.expo/` and `.wrangler/` remain generated/ignored.
- `.dev.vars` remains git-ignored and contains the local
  `GOOGLE_VISION_API_KEY`; its value was never printed or committed.
  `.dev.vars.example` contains only the placeholder and provider note.

## Verification

- Current checks (2026-12-15):
  - `bun run lint` — passed, 249 files checked (Biome) after the final docs
    and handoff edits.
  - `bun run typecheck` — passed 5/5 workspaces (shared, db, trpc, api, mobile).
  - `bun run test` — passed 496 tests:
    - 161 `bun:test` cases in `packages/shared` (9 files)
    - 75 `bun:test` cases in `packages/trpc` (2 files)
    - 186 Vitest cases in `apps/api` (20 files)
    - 74 `bun:test` cases in `apps/mobile` (16 files)
  - `cd packages/db && bunx drizzle-kit check` — passed after migration `0010`;
    ADR-0018 and ADR-0019 required no new migration.
  - `bunx expo export --platform web --output-dir /tmp/fairshare-web-export-2b`
    — passed; the final web bundle includes the `/receipt/scan` route.
  - `bunx wrangler d1 migrations apply fairshare-db --local` — applied
    `0010_receipt_scans.sql`; `0000`–`0010` are applied to local D1 only.
    Wrangler emitted a harmless local log-file EPERM warning after the
    migration succeeded.
  - Live Google Vision smoke (generated synthetic receipt only, no personal
    receipts): after billing was added, the first successful HTTP 200 response
    returned the expected text but mapped zero words. Inspecting the response
    showed that Vision omitted `word.text` and supplied characters via
    `symbols` with the break on the final symbol. The adapter now falls back to
    symbol text and break hints; the rerun returned one page, nine words, and the
    expected synthetic text. The adapter tests use fixtures/fake providers and
    no automated test makes a live provider call.
  - `bun run lint`, `bun run typecheck`, `bun run test`, and
    `bunx drizzle-kit check` were rerun after the ADR-0018 Phase 2A and
    ADR-0019 Phase 2B work; all passed with the counts above.
  - `bunx expo install --check` reported 12 existing packages behind the current
    Expo SDK patch versions; it did not flag the new
    `expo-image-picker@~58.0.10`/`expo-image-manipulator@~58.0.16` packages.
    `bunx expo-doctor` passed 18/20 checks; the failures were duplicate linked
    native modules for existing packages and the same SDK/typescript version
    drift. Neither was changed as unrelated dependency maintenance.
  - Parser/review-draft tests use synthetic observations only; no real receipt
    corpus or live OCR call was used for the parser. The mobile scan helpers are
    tested with a fake upload response/path; no live provider or device call was
    made.
  - `git diff --check` — passed after the final handoff edit.
  - A local scan for the `.dev.vars` API-key value outside `.dev.vars` found
    zero occurrences (value was never printed or committed).
- Earlier recorded checks remain in the prior handoff history: web/Android
  receipt smoke on 2026-12-07, Android build 2026-12-07, web export 2026-12-08,
  and device smoke for ADR-0013/0015 on 2026-12-08. They were not re-run for
  this slice except for the new web export above.
- Not run: native iOS/Android device smoke for scan capture, a native rebuild
  with the new modules, iOS build, concurrency stress tests, settlement/payment
  device smoke, remote migrations/deployment, production R2 operations.

## Open Issues / Assumptions

- **Zero-total receipts are rejected** by `receipt.create`. A free/fully
  discounted receipt needs an explicit empty-share policy first.
- **Confirmation is not stress-tested for concurrency.** The SQL is atomic and
  the tests cover mismatched shares, mismatched totals, no items, and
  successful confirmation, but no parallel writers are exercised.
- **Receipt detail loads items, claims, and shares sequentially.** That is four
  or more D1 queries per get/confirm (including creator resolution). Optimize
  only if latency matters.
- **Receipt list is capped.** `receipt.list` returns at most 200 newest receipts
  and reports `truncated`; real pagination is future work.
- **Draft edit races are guarded, not stress-tested.** The update batch checks
  confirmation atomically; parallel editors are last-write-wins.
- **No claim-history read endpoint.** `item_claim_events` is write-only for now.
- **The settlement cap is a read-check-write.** Concurrent records can both
  pass the outstanding-amount check and create a credit. The ledger stays
  arithmetically valid and a full duplicate is usually blocked after the first
  row, but a ledger-version optimistic guard is future work. No payee
  acknowledgement, self-void, settlement note, cross-trip settlement
  aggregation, or history pagination exists; history is capped at the newest
  200.
- **Settlement history maps through principal merges.** A historical row whose
  two members later merge renders against the surviving representative and
  nets to zero for that principal. The shared principal mapping is covered by
  existing merge tests; there is no dedicated settlement-merge integration
  test.
- **Balance reads are sequential per receipt.** Items, claims, and shares are
  loaded per confirmed receipt, roughly three D1 round trips per receipt.
- **Balance UI is largely device-tested; payment recording is not.** The
  endpoint has API integration and mobile helper tests and the web export
  passes. Net positions, transfers, and member linking passed device smoke on
  2026-12-08; the new record/void form and void confirmation have not been
  device-smoke-tested.
- **ADR-0013 is implemented and device-smoke-tested.** Offline placeholders,
  personal invites, generic-code placeholder selection + host approval,
  host-only recovery linking, item assignment, optional claiming, guest device
  links, and guest-account merging passed device smoke on 2026-12-08.
- **Guest device-token sessions have no Supabase session.** They are valid
  local sessions for 30 idle/90 absolute days but cannot be refreshed from
  Supabase when they expire; the guest needs a new device token or host
  recovery. The Account tab lists active sessions and can revoke one or all
  other devices.
- **Remote revocation durability starts at migration `0008`.** Sessions revoked
  before that migration lack `revoked_remotely`; recreate and revoke a session
  to exercise the durable path.
- **Host recovery is trip-scoped replacement.** A host can move a claimed guest member to a new guest device, but cannot restore the guest's other trips; full-device linking is self-service only.
- **Saved quick split detail is read-only.** The Account history opens the
  receipt header, items, claimant names, and per-person totals, but there is no
  edit or delete yet. A split is a non-authoritative snapshot and never affects
  balances (ADR-0014).
- **Personal invites are now six characters with a 10-minute expiry.** Existing
  12- or 43-character invites are invalid; generate fresh ones. The short window
  plus the per-IP join limit is the mitigation for the smaller code space.
- **Offline placeholder flow is covered by API tests and device smoke.** A
  placeholder can be a payer and claimant, confirmed, and included in balances
  without joining; the UI labels claiming as optional, and recovery/merge was
  exercised on device.
- **Live Google Vision smoke succeeds only for a synthetic receipt.** Billing
  is now enabled and the provider returns real word observations with the
  symbol fallback. No real receipt has been sent yet; the labeled corpus and
  parser evaluation remain future work. Keep the response-mapping fixture for
  the symbol-only word shape so a regression cannot silently drop all words.
  The two diagnostic calls made during debugging also hit Google Vision; only
  synthetic image data was sent.
- **Scan retention and cleanup are open.** Scan originals, raw provider JSON,
  and normalized observations accumulate in R2. There is no image download,
  deletion, or unattached/failed scan cleanup path yet. Decide and implement
  retention before treating scans as long-lived.
- **Deterministic parser is initial and limited.** The parser handles common
  single-column receipts with geometry/word-order lines, English/Finnish/Swedish
  summary labels, explicit ISO or dotted day-first dates, trailing amounts, and
  leading `N x` quantities. It does not claim multi-column or corpus coverage;
  slash dates and multiple totals become issues, and it does not invent missing
  values or convert currency. It has synthetic fixtures/tests only, no real
  receipt benchmark, no field-level confidence scoring, and no quality gate.
- **Review draft is separate from complete extraction.** `ReceiptReviewDraft`
  is non-authoritative prefill with nullable fields/issues; the serialized
  complete candidate remains `receiptExtractionSchema` (still complete-only,
  no partial LLM mapping). The future LLM path must map into the complete
  contract (and can separately prefill through the review draft) after user
  review.
- **Mobile capture/prefill is implemented but not device-smoke-tested.** The
  `receipt/scan` route and editor prefill compile in the web export and their
  pure helpers are tested, but camera/library permission prompts, cancellation,
  HEIC-to-JPEG conversion, large photos, upload/OCR failures, retry/manual
  fallback, and prefill/issue rendering need a native device pass after a
  rebuild with `expo-image-picker`/`expo-image-manipulator`. The two new
  packages match SDK 58; `expo install --check`/`expo-doctor` still report
  existing dependency drift and duplicate native-module links in other
  packages, unrelated to this slice.
- **No quality gate, labeled corpus/evaluation, LLM adapter, or image download
  endpoint.** The parser and mobile prefill are review aids; the quality gate
  and real-receipt benchmark remain future work. Unsupported-currency scan
  issues are displayed as review notes but are not currently a hard save block;
  decide whether they need explicit acknowledgement/blocking.
- **Scan attachment/retention edge cases.** A scan is attached only through
  `receipt.create`; canceled scan flows, failed scans, and parse-prefill
  failures can leave unattached R2 scans until retention cleanup is designed.
  The client previews only the local URI; there is no download endpoint.
- **Google Vision request defaults are intentionally un-tuned.** No language
  hints are sent. Word/block geometry and confidence are mapped where Google
  returns them; malformed optional values are dropped. Provider mapping is
  covered by synthetic fixtures, not a successful live call.
- **OCR provider spending is bounded but not free.** Uploads never call Google;
  processing is capped at 20 calls/hour per principal, scans are claimed before
  a provider call, cached successes are free, and failures require explicit
  retry. There is still no global/provider budget cap beyond the Google Cloud
  project controls.
- **Signed-out gate is device-smoke-tested.** The tab bar is hidden via
  `NativeTabs hidden`; the protected deep-link and Account/front-page behavior
  were exercised on device on 2026-12-08.
- **Web content under the top navigation bar.** Reported on 2026-12-07: some web
  elements render beneath the top nav; needs a top inset. Deferred — layout
  only.
- **`packages/db` still has no dedicated test runner.** Query behavior is
  covered through API Vitest.
- **Remote deployment.** `database_id` is a placeholder; Wrangler is not
  authenticated; no remote D1/R2 migration or deployment.

## Next Steps

1. Rebuild the native development client/APK with the new image modules and run
   device smoke for the scan flow: camera/library permission prompts,
   cancellation, HEIC-to-JPEG conversion, large photos, upload/OCR failures,
   retry/manual fallback, review issues, and prefill. Tune the 2,400-pixel/0.85
   preparation target only if real captures show accuracy or size problems.
2. Add the labeled receipt corpus/evaluation harness, evaluate the deterministic
   parser against real (consented/redacted) receipts, then tune quality-gate
   signals and add a separate vision-LLM escalation adapter that converges on
   the complete extraction contract.
3. Add account deletion, guest/account lifecycle cleanup, and merge-conflict
   resolution; then, only with explicit authorization, configure remote D1/R2,
   replace the `database_id` placeholder, apply migrations remotely, set the
   deployed secrets, and deploy.
4. Complete the remaining Phase 0 auth items: native mobile redirect URLs,
   CAPTCHA re-enable, and device smoke for the browser-return/magic-link paths
   (see `docs/auth-setup.md`). Add scan-retention cleanup before scans become a
   long-lived storage path.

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
`receipt.confirm` requires an unconfirmed receipt, a positive
total, at least one item, `items + extras = total`, exact payment shares, and
host/receipt-creator authority. Confirmation is one conditional UPDATE; do not
replace it with read-check-write. Confirmed receipts lock payment-share edits
and advertise `canEdit = false`. Payment shares are positive EUR-cent rows that
must sum exactly to the total; claims are self-service for the caller's own
active membership; the host can always moderate; the creator can moderate only
with `host_and_receipt_creator`; the default is `host_only`; every accepted
claim/removal appends to `item_claim_events`. `receipt.list` returns
newest-first summaries (capped at 200 with `truncated`); `receipt.update`
replaces an unconfirmed draft for the host/creator, rejects a confirmed
receipt, and clears payment shares when the total changes. The mobile receipt create/edit/
review/claim screens, trip receipt list, split-payment entry, and trip balance
screen are built. `balance.getTrip` uses confirmed receipts only, maps paid/owed
amounts to principals, reports unclaimed money separately, and nets non-voided
recorded settlements into the outstanding plan. ADR-0016 is implemented:
settlements are append-only; only the host or payer may record one for active
distinct principals, the amount is capped by both outstanding nets, and
corrections are host-only soft voids. Never reintroduce the ADR-0012 freeze.
ADR-0013/0014/0015/0016/0017/0018/0019 are implemented. Migration `0010` is
the latest and is applied to local D1 only; ADR-0018 and ADR-0019 added no
migration. The server-side Google Vision upload/OCR slice exists: `POST
/trips/:tripId/receipt-scans` stores a validated private image in R2,
`scan.process` claims the scan, calls Google Vision
`DOCUMENT_TEXT_DETECTION`, stores raw + normalized observations, caches success,
and records sanitized failures. The deterministic parser in
`packages/shared/src/parsing/` produces a non-authoritative
`ReceiptReviewDraft` with issue codes through read-only `scan.parse`;
`receipt.create` can attach an owned, same-trip, unattached, non-processing
scan atomically. The mobile `/receipt/scan` flow uses
`expo-image-picker`/`expo-image-manipulator` to JPEG-encode at a 2,400-pixel
maximum edge, uploads via `authorizedFetch`, shows retry/manual fallback, and
passes `scanId` to the existing editor, which loads `scan.parse`, prefills and
shows issues. The review draft is not financial data; complete extraction
remains `receiptExtractionSchema`. The quality gate, labeled corpus, and LLM
escalation are not implemented. Parser coverage is initial and fixture-only;
do not treat it as validated against real receipts. The live Vision smoke now
succeeds for a synthetic receipt; Vision may omit `word.text` and provide
`symbols`, so keep the symbol text/break fallback and its fixture. The ADR-0019
Phase 2B changes are committed; a native rebuild and device smoke are still
needed for the new native modules. Never log image bytes, OCR text, raw
provider JSON, or `GOOGLE_VISION_API_KEY`; never expose raw R2 keys as public
URLs; preserve the uploader-only processing/parsing checks, conditional claim,
rate limits, cached success behavior, and guarded scan attachment. Account
lifecycle cleanup and deployment remain.
Guest device tokens create additional local sessions for the same guest
principal (concurrent devices); host-issued member invites are trip-scoped
replacements and must never target account-backed or host members. Remote
session revocation is durable and must stay that way: never let `/auth/exchange`
resurrect a `revoked_remotely` session. The merge-aware query layer is implemented: use
`listTripMemberPrincipals` + `toPrincipalContributions` for balances, and call
`checkItemClaimIntegrity` / `checkSettlementIntegrity` before any claim or
settlement write. Do not deploy or run remote migrations without explicit
authorization.
