# ADR-0012 — Receipt payment shares, self-service item claims, and moderation

- **Date:** 2026-12-05
- **Status:** Proposed

## Context

The trip shell has no receipt or balance path yet. `receipts` has no payer
column, so `paidCents` cannot be derived from persisted data, and
`toPrincipalContributions` currently accepts caller-supplied paid amounts.

Item claims are a many-to-many set: `item_claims` has a composite primary key on
`(item_id, member_id)`, and multiple members may claim the same item, which
ADR-0003 splits evenly. The existing `claimSetInputSchema` replaces the whole
claim set for an item. That is a coordinator-style API and is unsuitable for
concurrent self-service editing: two members could overwrite each other.

The product direction from the design discussion is:

- every active member can claim and unclaim their own items;
- the host can always moderate claims;
- the receipt creator may be allowed to moderate claims on receipts they
  created, controlled by a small host-only trip setting;
- a receipt has one or more payment shares; a single payer is the common case,
  but split payments should not require a different receipt model.

This ADR records the proposed plan and the questions that must be settled before
implementation. It is not accepted yet.

## Decision

### Payment shares

- Model payment as one or more **payment shares**, not as a single payer column
  and not as a receipt mode flag.
- Proposed table: `receipt_payers` (name TBD) with
  `(receiptId, memberId, amountCents)`; unique `(receiptId, memberId)`.
- One payer is one row. Multiple payers are several rows. There is no
  `isMultiPayer` field and no separate receipt type.
- Each amount is a non-negative integer number of EUR cents. Only positive
  shares are stored.
- The sum of payment shares must equal the receipt total exactly before the
  receipt is financially usable. A mismatch is surfaced, not assigned silently.
- Payment shares are independent of item claims: a payer may claim no items,
  and a claimant may pay nothing.
- The payer must be an active trip member when the share is added. Historical
  payment rows remain attributed after removal or merge, and balances aggregate
  by principal using the existing merge-aware mapping.

### Item claims: self-service

- Add a self-service claim contract instead of reusing
  `claimSetInputSchema`: an item-level toggle (`{ itemId, claimed }`) or
  explicit add/remove operations.
- The server derives the caller's member id from the active trip membership.
  The client never supplies another member id for a self-claim.
- Claim and unclaim are idempotent and affect only the caller's
  `(itemId, memberId)` row.
- The receipt must be confirmed, matching the existing
  `checkItemClaimIntegrity` rule.
- Multiple members may claim the same item; the existing even-split policy
  applies.
- A removed member cannot add or remove claims through the self-service path.

### Moderation

- Every active member controls only their own claims.
- The host can always remove any claim on the trip. Moderation removes an
  invalid claim; it does not add a claim on another member's behalf.
- A receipt creator can remove claims on receipts they created only when the
  trip setting `claimModeration` is `host_and_receipt_creator`. The default is
  `host_only`.
- The setting is host-only to change, visible to members, and applies to future
  moderation actions. It does not retroactively rewrite claims.
- A member can re-claim an item after a moderator removes it. Moderation is a
  correction tool, not a permanent lock.

### Trip setting and receipt creator

- Add `receipts.createdByMemberId` at receipt creation; it is immutable and
  used for display and creator moderation.
- Add a trip-level moderation setting, proposed
  `trips.claimModerationMode` with values `host_only` and
  `host_and_receipt_creator`.
- Authorization resolves the creator's effective membership through the
  principal merge model; an unresolved merge conflict falls back to host-only.
  The host remains the final authority.
- The setting lives in a small host-only trip settings screen, not in the
  receipt flow.

## Open Questions

These must be resolved before or during implementation:

- **Who may create or edit payment shares?** The host and receipt creator are
  the natural candidates; whether a payer can edit or confirm their own share
  is undecided.
- **Receipt confirmation order.** Should payment shares be complete before the
  receipt is confirmed? The current gate allows item claims only after
  confirmation, so the proposed order is: review items/extras → payment shares →
  confirm → item claims. Confirm whether confirmation is a data-quality gate or
  a financial lock.
- **Unclaimed items.** ADR-0003 keeps unclaimed items and their proportional
  extras separate. Decide how a payer's out-of-pocket amount for unclaimed items
  is surfaced without silently redistributing it.
- **Moderation audit.** Should removal be a hard delete or a soft delete with
  moderator/timestamp history? A soft-delete/audit record is safer for financial
  disputes but changes claim queries.
- **Receipt total changes.** If items/extras change after payment shares are
  set, the shares must be revalidated; decide whether the receipt is locked or
  the UI simply blocks confirmation.
- **Creator authority.** Should the receipt creator always be able to edit
  items, extras, and payment shares on their own receipt, independent of the
  moderation setting? The tentative answer is yes, but it is not decided here.
- **Multiple hosts.** The schema uses an `isHost` flag without a unique
  constraint; decide how host moderation resolves if more than one member is
  marked host.
- **Removed/merged creator.** Decide the exact fallback when the creator's
  membership was removed or is part of an unresolved merge conflict.
- **Settlement interaction.** Removing or changing a claim after a settlement
  has been recorded must not silently rewrite financial history; the settlement
  lifecycle remains open.

## Consequences

- A new table and migration are required for payment shares, plus a receipt
  creator column and a trip moderation setting.
- The claim API must change from full-set replacement to per-caller operations;
  this is a security improvement, not only a UX change.
- The single-payer UI can remain simple: select one member, auto-fill the total,
  and hide the amount field. “Split payment” exposes the multi-payer rows later.
- Authorization tests must cover self-claim, cross-member denial, host
  moderation, creator moderation on/off, and removed-member denial.
- Financial tests must cover payment sum equality, multiple claimants, rounding
  via ADR-0002/0003, and principal-keyed balance aggregation.
- No code or migration is implemented by this proposal.

## Alternatives Considered

- **Single payer column now, migrate later.** Simpler for the first receipt, but
  split payments are common enough and migration plus API/UI rework is avoidable.
- **An `isMultiPayer` flag or two receipt types.** Rejected: one payment-share
  list with one or more rows is simpler and avoids duplicate validation paths.
- **Reuse `claimSetInputSchema` for self-service.** Rejected: it replaces the
  whole set and allows one member to overwrite another's claim.
- **Host-only claims or host-set claims.** Rejected as the default: it creates a
  bottleneck and does not match the collaborative product direction.
- **Any member may edit any claim.** Rejected: no accountability and easy silent
  overwrites.
- **A settings matrix for every action.** Rejected for the MVP; one moderation
  policy is easier to explain and test. Payment editing and confirmation remain
  separate decisions.

## Related

- ADR-0002 — largest-remainder allocation
- ADR-0003 — receipt split semantics and the unclaimed bucket
- ADR-0004 — principal-keyed balance aggregation
- ADR-0005 — confirmed-receipt gating
- ADR-0007 / ADR-0008 — membership, merge, and session authority
- ADR-0011 — host-only capability and trip policy precedent
