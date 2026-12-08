# ADR-0016 — Settlement ledger applied to balances with explicit voids

- **Date:** 2026-12-08
- **Status:** Accepted (implemented 2026-12-08)
- **Relates to:** ADR-0001/0004 (money and debts), ADR-0006 (EUR only), ADR-0007/0008 (identity), ADR-0012 (payment shares, claims, and the retired settlement freeze)
- **Supersedes in part:** ADR-0012's settlement freeze (see Decision → Retiring the freeze)

## Context

`balance.getTrip` derives each principal's position from confirmed receipts:
payment shares supply what a principal paid, item claims supply what they owe, and
`simplifyDebts` suggests transfers. The `settlements` table has existed since
`0000`, but no endpoint writes it. The balance response therefore reports a
`settlementsRecorded` flag and still shows receipt-derived figures only.

ADR-0012 introduced a guard for that gap: once any settlement row exists, claim
mutations, payment-share replacement, receipt confirmation, and draft
replacement are rejected with a conflict. The freeze protected a balance that
ignored the settlement. It also means a trip cannot keep recording receipts
after a first payment, and `receipt.create` is oddly still allowed, so a settled
trip can accumulate drafts that can never be confirmed.

The open questions recorded in the README and handoff were: whether settlement
is full or partial, who records it, and what unfreezes. The product needs the
common case: one member pays another after the receipts are settled, the balance
updates, someone made a mistake and it is corrected, and the trip remains usable
for later receipts. D1 has no interactive transaction; any lifecycle must fit
the existing conditional-statement and batch patterns.

## Decision

### Settlement is a ledger fact, not a receipt adjustment

- A `settlements` row records that `fromMemberId` paid `toMemberId`
  `amountCents` outside the app. It never rewrites a receipt, item, claim, or
  payment share.
- Rows are append-only. There is no edit and no hard delete. A mistaken row is
  voided (below), which preserves the financial history that ADR-0007 and the
  `settlements` foreign keys already protect.
- Balances are computed as before from confirmed receipts, then the non-voided
  settlement amounts are applied to the principal-keyed net positions: the payer
  moves toward zero by the paid amount, the payee by the received amount. The
  receipt-derived `paidCents` and `owedCents` stay untouched, and `netCents`
  becomes the **outstanding** position after recorded payments.
- Because settlement deltas sum to zero, total net value is conserved. The
  existing invariant that `simplifyDebts`'s `unallocatedCents` equals the
  unclaimed bucket still holds.
- The balance response lists the trip's settlement history so the payer, payee,
  and outstanding plan are visible without a second read.

### Retiring the freeze

- ADR-0012's rule that any settlement freezes claims, payment shares, receipt
  confirmation, and draft replacement is superseded. `hasTripSettlements` and
  the `settlements_exist` result reasons are removed, along with the
  `NOT EXISTS (settlements …)` predicates in `confirmReceiptIfConsistent` and
  `updateReceiptDraft`.
- The freeze is no longer needed for consistency:
  - confirmation still checks its own invariants atomically in one `UPDATE`;
  - confirmed receipts and their payment shares remain immutable, so paid
    attribution cannot change;
  - claim changes recompute who owes what, but never alter a recorded payment;
  - a payment recorded before the balance moves is still a historical fact, and
    any later overpayment simply shows as a credit.
- Keeping the freeze while adding self-service recording would make the first
  payment a permanent close-out. Making that first write host-only would turn
  self-service settlement into a host bottleneck and still leave the abortive
  `receipt.create` gap. A separate close-out state is unnecessary for the ledger
  model and is rejected for this slice.

### Recording

- `settlement.record` is available to an active trip member who is the **host**
  or the **payer** of the settlement. The server derives the caller's active
  membership; a client cannot authorize another member's payment. A host may
  record on behalf of any active payer. The payee does not confirm receipt in
  this slice.
- Both referenced members must be active members of the settlement's trip with
  no `removed_at` or `merged_into_member_id`, and must resolve to **different
  effective principals**. A member and their merged duplicate are the same
  person and cannot settle with themselves. Member rows, not principal ids, are
  accepted on the wire, so principal ids never reach the client.
- The amount is a strictly positive integer number of EUR cents. Currency is the
  trip's EUR currency (ADR-0006); there is no settlement-level currency column.
- Partial payments are allowed. The amount may not exceed either the payer's
  outstanding net debt or the payee's outstanding net credit at the time of the
  write. Paying a non-creditor, overpaying a creditor, or recording when the
  payer is not a net debtor is rejected as an amount error. The rule is
  principal-wide, so any creditor/debtor pair is valid, not only the exact pair
  suggested by `simplifyDebts`.
- The cap is a read-check-write: the balance is computed, then the row is
  inserted. D1 serializes writes but not the preceding read, so two concurrent
  records can both pass the cap. The result is arithmetically valid — an
  overpayment appears as a credit — and is preferred over a complex guarded
  `INSERT … SELECT` that cannot express receipt-derived splits in SQL. A
  ledger-version optimistic guard is future work. A full duplicate payment is
  usually blocked because the first row consumes the outstanding amount; the
  mobile button also disables while the request is in flight.

### Voiding

- `settlement.void` is host-only in this slice. It sets `voided_at` and
  `voided_by_member_id` on one row; it never deletes.
- Voiding is a conditional update on `voided_at IS NULL`, so a concurrent or
  repeated void is idempotent and cannot overwrite the original void metadata.
- Voided rows remain in the history returned by `balance.getTrip` and are
  excluded from netting. They are never edited or silently hidden.
- Self-void by the recorder is deferred; a mistaken payer asks the host. This
  keeps correction authority aligned with the host's other financial powers
  while the feature is new.

### Reading

- `balance.getTrip` (any active trip member) returns:
  - the same receipt-derived member paid/owed figures as today;
  - `netCents` per member after non-voided settlement netting;
  - `transfers` as the outstanding suggested plan;
  - `settlements`: newest-first history entries with the representative member
    id, both display names, amount, `recordedAt`, and nullable `voidedAt`;
  - `settlementsTruncated` when the newest-200 cap omits older history. The
    cap applies to the displayed history only; netting always reads every row.
- `settlementsRecorded` is replaced by the list. There is no separate settlement
  list endpoint in this slice; the balance read is the single consistent money
  view.

### Persistence

- Migration `0009` adds three nullable columns to `settlements`:
  `created_by_member_id` (the recorder), `voided_at`, and
  `voided_by_member_id`. Member references use `ON DELETE RESTRICT`, matching
  the existing history-protecting foreign keys.
- The migration uses `ALTER TABLE … ADD COLUMN`, not a table rebuild, so existing
  settlement rows survive and no cascading delete path is introduced.
- The existing positive-amount and distinct-member checks remain.

### Visibility, removal, and merges

- Recording resolves merges with `listTripMemberPrincipals`, the same mapping
  the balance calculation uses. A historical settlement whose member row is
  removed or merged later stays in the history and nets to that member's
  effective principal.
- Removing a member does not delete their settlements. Recording a new
  settlement requires both members to be active, so a removed member cannot be
  paid through the app until they return.

## Consequences

- Migration `0009` is the new latest migration and is applied to local D1 only
  in this session; no remote operation.
- The public balance contract changes: `settlementsRecorded` is replaced by
  `settlements` + `settlementsTruncated`, and member/transfer docs now describe
  outstanding amounts. API, mobile, tests, and docs move together.
- New procedures `settlement.record` and `settlement.void`; `checkSettlementIntegrity`
  is now called by a write path, closing the earlier "read-only, no writer"
  gap.
- Claim/share/confirmation/draft tests that asserted the freeze are rewritten to
  assert the ledger behavior: a recorded settlement does not block later
  financial work.
- The mobile Balances screen records a suggested transfer (amount prefilled and
  editable within the suggestion), shows recorded payments, and lets the host
  void one with a confirmation. There is no payee acknowledgement or
  settlement-level note yet.
- Cross-trip balances and settlement aggregation remain out of scope. The ledger
  is per trip and keyed by principals only for the trip view.

## Alternatives Considered

- **Keep the freeze and treat the first settlement as a close-out.** Rejected:
  it makes a member's first real payment an irreversible lock, blocks receipts
  that arrive after a partial settle-up, and still needs a deliberate host-only
  close-out action or a member can freeze the trip by mistake.
- **Host-only settlement recording.** Rejected for this slice: the common case
  is each payer recording their own transfer, and a host bottleneck does not
  improve safety once the server validates membership and the cap. Host-only
  void keeps correction authority conservative.
- **Mutate payment shares or receipt totals to represent a settlement.**
  Rejected: it would falsify receipt attribution and break the confirmed-receipt
  immutability that ADR-0012 established.
- **Hard-delete a mistaken settlement.** Rejected: financial history must not
  disappear. A void keeps the row and its author/time.
- **Receive-only or any-member recording.** Rejected: a non-payer asserting
  another member's payment has no accountability. Payee acknowledgement can be
  added later without changing the ledger.
- **Exact suggested-transfer amounts only.** Rejected: partial payments are
  common, and the cap against principal nets already prevents overpayment.
- **SQL-enforced settlement cap.** Rejected: the cap depends on receipt item
  splits and claims, which are computed in the domain layer, not expressive in a
  D1 conditional insert. The concurrency caveat is documented instead.
- **A `trips.settled_at` close-out state.** Not needed for the ledger model;
  rejected as extra state without a current product requirement.

## Related

- ADR-0001 — integer cents
- ADR-0004 — principal-keyed balance aggregation and debt simplification
- ADR-0006 — EUR-only currency
- ADR-0007 / ADR-0008 — memberships, merges, and session authority
- ADR-0012 — payment shares, claims, and the superseded settlement freeze
- ADR-0013 — active/removed/placeholder membership semantics
