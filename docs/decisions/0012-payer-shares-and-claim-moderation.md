# ADR-0012 — Receipt payment shares, self-service item claims, and claim moderation

- **Date:** 2026-12-05
- **Status:** Accepted

> **Superseded in part by [ADR-0016](0016-settlement-ledger-and-voids.md)
> (2026-12-08):** the rule that any recorded settlement freezes claims, payment
> shares, receipt confirmation, and draft replacement is retired. Recorded
> settlements are now applied to principal-keyed balances and corrected with an
> explicit host-only void. The rest of this record still applies.

## Context

The trip shell has no receipt or balance path yet. `receipts` has no payer
column, so `paidCents` cannot be derived from persisted data, and
`toPrincipalContributions` currently accepts caller-supplied paid amounts.

Item claims are a many-to-many set: `item_claims` has a composite primary key on
`(item_id, member_id)`, and multiple members may claim the same item, which
ADR-0003 splits evenly. The existing `claimSetInputSchema` replaces the whole
claim set for an item. That is a coordinator-style API and is unsuitable for
concurrent self-service editing: two members could overwrite each other.

The product direction is:

- every active member can claim and unclaim their own items;
- the host can always moderate claims;
- the receipt creator may be allowed to moderate claims on receipts they
  created, controlled by a small host-only trip setting;
- a receipt has one or more payment shares; a single payer is the common case,
  but split payments should not require a different receipt model.

The open questions in the proposal are resolved below. This ADR is accepted as
the policy for the server-first payment-share, claim, moderation, and receipt
create/get/confirm slice. The mobile receipt/claim UI, balance endpoints, OCR,
a receipt update/correction endpoint, and settlement writes remain out of
scope.

## Decision

### Payment shares

- Model payment as one or more **payment shares**, not as a single payer column
  and not as a receipt mode flag.
- Table `receipt_payment_shares` with `(receipt_id, member_id, amount_cents)`
  and a composite primary key on `(receipt_id, member_id)`. One payer is one
  row; multiple payers are several rows. There is no `isMultiPayer` field and
  no separate receipt type.
- Each amount is a strictly positive integer number of EUR cents. Only positive
  shares are stored.
- The sum of payment shares must equal `receipts.total_cents` exactly. The
  server rejects a replacement set whose sum differs; the database cannot
  express this cross-row invariant, so the API service is the enforcement
  point.
- Payment shares are independent of item claims: a payer may claim no items,
  and a claimant may pay nothing.
- Every share's member must be an **active** member of the receipt's trip when
  the set is written. Historical payment rows remain attributed after a member
  is removed or merged, and future balances aggregate by principal using the
  existing merge-aware mapping.
- Only the **host and the receipt creator** may create or replace payment
  shares. Other members are read-only. Payers do not edit their own share in
  this slice; a per-payer confirmation flow would need its own decision.
- Payment shares may be written only while the receipt is **unconfirmed**.
  Confirmation requires the shares to sum exactly to the total. Once
  confirmed, the receipt's financial fields (items, extras, total, and payment
  shares) are locked in this slice; reopening is an explicit future flow, not a
  silent edit.
- Replacing shares is a full-set delete-and-insert in one D1 batch. Concurrent
  editors are serialized by D1 and the last accepted set still satisfies the
  exact-total rule.
- `receipts.created_by_member_id` records the receipt creator, is set at
  receipt creation, and is immutable. It is nullable for legacy rows; a null
  creator grants no creator authority.

### Item claims: self-service

- Add a self-service contract (`{ itemId, claimed }`) instead of reusing
  `claimSetInputSchema`; remove the coordinator-style full-set schema.
- The server derives the caller's member id from the caller's own active trip
  membership. The client never supplies another member id for a self-claim.
- Claim and unclaim are idempotent and affect only the caller's
  `(itemId, memberId)` row.
- The receipt must be confirmed, matching the existing
  `checkItemClaimIntegrity` rule.
- Multiple members may claim the same item; the existing even-split policy
  applies.
- A removed member cannot add or remove claims through the self-service path.
- Every accepted claim or unclaim transition appends an audit event; an
  idempotent request that changes no state does not append one.

### Moderation

- Every active member controls only their own claims.
- The host can always remove any claim on the trip. Moderation removes an
  invalid claim; it does not add a claim on another member's behalf.
- A receipt creator can remove claims on receipts they created only when the
  trip setting `claim_moderation_mode` is `host_and_receipt_creator`. The
  default is `host_only`.
- The setting is host-only to change, visible to members in the trip detail,
  and applies to future moderation actions. It does not retroactively rewrite
  claims.
- A member can re-claim an item after a moderator removes it. Moderation is a
  correction tool, not a permanent lock.
- Every active membership row with `is_host = true` has full host powers. The
  schema intentionally does not enforce a single host; multiple hosts are
  allowed and equivalent.
- Creator authority resolves the creator's **effective principal** through
  `principal_merges` and `merged_into_member_id`. If the creator's effective
  principal has an active membership in the trip, that row is the creator. If
  the creator membership is gone or the merge resolution is ambiguous, creator
  moderation is unavailable and the host-only fallback applies.
- The setting gates only claim removal. The receipt creator may always edit
  their own receipt's content and payment shares, independent of the claim
  moderation setting.

### Claim audit

- Add an append-only table `item_claim_events`:
  `(id, item_id, member_id, action, actor_member_id, created_at)`.
- `action` is one of `claimed`, `unclaimed`, or `moderated_removed`.
  `actor_member_id` is the caller for self-service transitions and the
  moderator for a moderation removal.
- `item_claims` remains the authoritative **active-state** table. Removal is a
  hard delete of the active row. The event table supplies the history that a
  soft-delete column would otherwise carry, and records successful claims as
  well as removals.
- The state change and its event are written in one D1 batch. A repeated
  idempotent request writes no second event.
- Audit events are not authorization data. This slice does not expose a read
  endpoint for them; receipt/review screens can read them later.

### Trip setting

- Add `trips.claim_moderation_mode` as a non-null text column with values
  `host_only` and `host_and_receipt_creator` and a default of `host_only`. The
  shared schema and the host-only update service enforce the two values; the
  migration deliberately uses `ALTER TABLE` rather than rebuilding the `trips`
  parent table, which would risk cascading existing memberships and receipts.
- The setting lives in trip settings, not in the receipt flow. It is host-only
  to update and included in the trip detail DTO.

### Unclaimed items, totals, and settlements

- Unclaimed items and their proportional extras remain an explicit
  trip-level bucket under ADR-0003. They are never redistributed to claimants
  or assigned to the receipt creator. The future balance view must surface the
  unclaimed amount separately.
- Receipt financial fields are locked after confirmation in this slice. Any
  future edit flow must revalidate payment shares against the total before the
  receipt becomes financially usable again.
- Payment shares are validated against `receipts.total_cents`. The receipt
  review/confirmation flow enforces `items + extras = total` at confirmation,
  because `splitReceipt` allocates the computed amount. Drafts may not
  reconcile so the review UI can show the discrepancy, but they cannot be
  confirmed until the amounts are corrected.
- Once any settlement exists for a trip, all claim mutations (self-service and
  moderation) and payment-share replacements are rejected with a conflict.
  Receipt confirmation also rejects a trip with a settlement. Settlement
  void/reopen and post-settlement correction are a separate lifecycle decision.
  **Superseded by ADR-0016 (2026-12-08):** recorded settlements no longer
  freeze claims, shares, confirmation, or draft replacement; see that record for
  the applied-ledger and explicit-void policy.
- No balance endpoints, OCR, receipt update/correction, or settlement writes are
  added by this ADR.

### Receipt creation and confirmation (implemented 2026-12-05)

- `receipt.create` is open to any active trip member. It persists a draft with
  `createdByMemberId` set to the caller's active membership, the items,
  merchant/purchased date, extras, and a positive total. A draft may not
  reconcile (items + extras ≠ total) so the review view can show the
  discrepancy; a draft whose computed total is negative is rejected.
- `receipt.get` is available to any active trip member and returns the
  server-authoritative detail: items, active claims, payment shares, computed
  reconciliation, confirmation state, and the viewer's `canEdit` /
  `canModerateClaims` capabilities. It omits `imageKey` and principal ids.
- `receipt.confirm` is restricted to the host or receipt creator. It requires an
  unconfirmed receipt, a settlement-free trip, at least one item, a positive
  total, `items + extras = total`, and payment shares summing exactly to
  `receipts.total_cents`.
- Confirmation is one conditional `UPDATE` that checks every invariant and sets
  `confirmed_at` in the same statement. D1 has no interactive transaction, so a
  read-then-write would be racy; with the single statement a concurrent edit or
  settlement affects zero rows instead of confirming inconsistent financial
  data. Confirming an already confirmed receipt is idempotent for an authorized
  caller.
- Confirmed receipts are locked: payment-share replacement returns a conflict
  and the detail advertises `canEdit = false`. `receipt.update` (added
  2026-12-07) replaces an unconfirmed draft's fields and items; see below.
- Confirmation does not create claims, assign unclaimed money, or write
  balances.

### Receipt listing and draft update (implemented 2026-12-07)

- `receipt.list` is available to any active trip member. It returns
  newest-first summaries for one trip: id, merchant, purchase date, creator,
  timestamps, confirmed state, item count, declared total, items total, and
  whether the draft reconciles. It omits items, claims, payment shares, and
  `imageKey`. The list is capped at 200 rows and reports `truncated` when older
  receipts were omitted; pagination is future work.
- `receipt.update` replaces a draft's merchant, purchase date, full item list,
  extras, and declared total. It is restricted to the host or receipt creator,
  rejects a confirmed receipt, and rejects any trip with a settlement. It
  validates the same amount rules as create: at least one item, a positive
  declared total, and a non-negative computed total; a draft may still fail to
  reconcile so the review screen can show the discrepancy.
- The update is one conditional D1 batch. The header `UPDATE`, item `DELETE`,
  and the guarded `INSERT ... SELECT` that writes the replacement items all
  check `confirmed_at IS NULL` and "no settlement in the trip" in the same
  atomic batch, so a concurrent confirmation or settlement makes the whole edit
  a no-op rather than adding items to a locked receipt. Claims cannot exist on
  an unconfirmed receipt, so replacing items does not orphan claim rows.
- A total change deletes the receipt's payment shares, because shares were
  allocated against the old total. Shares are kept when the total is unchanged.
  The response exposes `paymentSharesReconcile`, so the client requires a new
  payer allocation before confirmation.
- `receipt.update` does not add optimistic concurrency between two authorized
  editors; D1 serializes the batches and the last accepted edit wins.
  Confirmation and settlement remain the hard concurrency gates.
- The payment section records one or more positive shares per active member
  with a “Full” single-payer shortcut; the client rejects unparseable,
  non-positive, partial, or overallocated sets before calling
  `receipt.setPaymentShares`. The server revalidates the same rules.

## Consequences

- Migration `0004` adds two tables, `receipts.created_by_member_id`,
  `trips.claim_moderation_mode`, and the claim-event table. The schema now has
  fourteen tables.
- The API adds trip moderation-setting, receipt create/get/confirm/list/update,
  payment-share, self-claim, and moderation procedures. The mobile receipt
  create/edit/review screens, split-payment share entry, self-claims, and
  claim-moderation removal are implemented; balances and settlement writes
  remain future work.
- The claim contract becomes per-caller. That is a security improvement over
  full-set replacement, not only a UX change.
- The mobile review screen records one or more positive shares: each active
  member gets an amount field, a “Full” shortcut makes one member the sole
  payer, and the client enforces the exact-total rule before submitting
  (implemented 2026-12-07). The server still revalidates the exact sum and
  active-member rule.
- Tests must cover receipt creation, listing, draft replacement (including the
  total-change share reset), the positive-total and reconciliation gates, the
  atomic confirmation condition, idempotent confirmation, the settlement
  freeze, self-claim, cross-member denial, host moderation, creator moderation
  on and off, removed-member denial, merge-resolved creator authority, the
  host-only fallback, exact share sums, and audit-event contents.
- D1 has no interactive transactions. Receipt confirmation is a single
  conditional `UPDATE`; claim transitions, share replacement, and receipt draft
  replacement use `db.batch`. Other read-check-write paths keep the existing
  caveat.
- Financial tests must cover payment-sum equality, multiple claimants,
  rounding via ADR-0002/0003, and future principal-keyed balance aggregation.

## Alternatives Considered

- **Single payer column now, migrate later.** Simpler for the first receipt, but
  split payments are common enough and migration plus API/UI rework is avoidable.
- **An `isMultiPayer` flag or two receipt types.** Rejected: one payment-share
  list with one or more rows is simpler and avoids duplicate validation paths.
- **Reuse `claimSetInputSchema` for self-service.** Rejected: it replaces the
  whole set and allows one member to overwrite another's claim.
- **Soft-delete claims instead of an event table.** Rejected after review:
  soft-delete keeps only the latest removal and cannot record successful claims
  as history. An append-only event table records both transitions and leaves
  `item_claims` as a simple active-state table.
- **Host-only claims or host-set claims.** Rejected as the default: it creates a
  bottleneck and does not match the collaborative product direction.
- **Any member may edit any claim.** Rejected: no accountability and easy silent
  overwrites.
- **A settings matrix for every action.** Rejected for the MVP; one moderation
  policy is easier to explain and test. Payment editing and confirmation remain
  separate decisions.
- **Resolve host powers by the first/earliest host.** Rejected: any active host
  having full powers is simpler and does not silently disable a second host.

## Related

- ADR-0002 — largest-remainder allocation
- ADR-0003 — receipt split semantics and the unclaimed bucket
- ADR-0004 — principal-keyed balance aggregation
- ADR-0005 — confirmed-receipt gating
- ADR-0007 / ADR-0008 — membership, merge, and session authority
- ADR-0011 — host-only capability and trip policy precedent
