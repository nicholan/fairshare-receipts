# ADR-0014 — Save quick splits as account-scoped snapshots

- **Date:** 2026-12-07
- **Status:** Accepted

## Context

ADR-0013 made the single-receipt quick split a local-only calculator: it used
`splitReceipt`, created no trip, and persisted nothing. That is still the right
default for a one-off split, but users want a receipt they calculated once to
remain visible in their account history.

Reusing the trip model would create fake trips, principals, memberships, and
receipts for something that is not collaborative and has no financial authority.
Storing the calculator only on the device would lose the history when switching
devices and would not follow a guest who upgrades to an account.

## Decision

- Quick split remains **local-first**. The calculator works without saving;
  saving is an explicit, optional action.
- `quickSplit.save` stores an **account-scoped snapshot** in `quick_splits`:
  owner principal, title, EUR total, participant/item counts, created time, and
  a JSON payload containing the optional merchant and purchase date, the
  validated people, items, claimant ids, tax/tip, and the server-recomputed
  per-person shares.
- `quickSplit.get` returns the full snapshot to its owner only: receipt header,
  every item, who claimed each item, per-person totals, tax/tip, and unclaimed
  money. `quickSplit.list` remains the summary projection for the Account tab.
- The server recomputes the split with the shared `splitReceipt` helper before
  writing. A saved snapshot is not trusted from the client and is not a ledger:
  it has no trip, receipt, membership, claim, payment-share, or settlement
  relationship, and it never affects balances.
- The title is optional; it defaults to the first item's description. History
  lists the newest 50 snapshots for the owner.
- Guest principals may save. On a guest→account merge, the existing
  `mergeGuestIntoAccount` batch moves `quick_splits.owner_principal_id` to the
  account principal, so history survives the upgrade.
- The mobile app exposes this as a global **Quick receipt** tab next to
  **Trips** and **Account**. The calculator collects an optional split name,
  merchant, and purchase date. The Account tab shows the saved history and opens
  a read-only detail screen with the receipt header, item claims, and per-person
  totals.
- Editing and deleting saved splits are not implemented yet. Saving the same
  draft twice creates two snapshots.

## Consequences

- Migration `0006` adds `quick_splits`; it is the eighteenth table and does not
  change trip/receipt relationships.
- `quickSplit.save` / `quickSplit.list` are protected tRPC procedures. The
  public DTO is summary-only; the payload remains internal until a history
  detail screen is designed.
- Guest saves are retained through guest→account merges. Deleting a principal
  cascades to its saved splits (account deletion is not implemented yet).
- The snapshot preserves the calculation at save time. Changing allocation
  rules later must not silently rewrite old history.
- A saved quick split must not be used as evidence of payment or as input to
  balance calculations; the trips domain remains authoritative. The detail view
  is read-only in this iteration.
- A full trip-style backend for quick splits was rejected: it would duplicate
  the trip, membership, and receipt model for a non-collaborative calculator.
  A device-local history was also rejected: it would not survive an account
  upgrade or device switch.
