# ADR-0004 — Simplify debts with greedy max-creditor/max-debtor matching

- **Date:** 2026-11-25
- **Status:** Accepted

## Context

After receipts are split, each participant has a net position (paid minus owed). Settling every pair separately produces many transfers. The product promise is to reduce the number of transfers, including across multiple trips.

Implemented in `packages/shared/src/debts.ts` (`buildBalances`, `simplifyDebts`, `simplifyAcrossTrips`, `toPrincipalContributions`) and `packages/db/src/queries/trips.ts` (`listTripMemberPrincipals`).

## Decision

- `buildBalances` derives `netCents = paidCents - owedCents` per participant.
- `simplifyDebts` greedily matches the largest outstanding creditor with the largest outstanding debtor, emits one transfer per match, and repeats. Ordering is by remaining amount descending, then participant id ascending, so the output is deterministic.
- Each match reduces at least one side to zero, so the result contains at most `n - 1` transfers for `n` participants and preserves every net position.
- `unallocatedCents` reports the sum of net positions. A positive value means creditors are owed money that no debtor can settle (for example, unclaimed items); it is surfaced rather than hidden.
- `simplifyAcrossTrips` aggregates `paidCents`/`owedCents` per participant across trips before simplifying, which is what actually reduces transfers overall.
- `participantId` is a stable **principal/person** key, not a per-trip `trip_members.id`. The API layer must map each trip's member rows to the principal before building contributions; otherwise the same person appears under a different id in every trip and cross-trip netting silently fails.
- `toPrincipalContributions` performs that mapping. It takes membership links plus member-keyed `paidCents`/`owedCents`, rejects duplicate member links, contributions for unknown members, negative amounts, and non-integer amounts, sums multiple contributions (and multiple member rows) for the same principal, and returns contributions ordered by principal id. Every linked principal is present, including one with no contributions. The database layer supplies the links via `listTripMemberPrincipals`, which resolves guest→account merges and unresolved conflict rows to the account principal and fails closed on a null principal, an unknown conflict target, or multiple merge targets.
- Only EUR contributions may reach these helpers: ADR-0006 constrains persisted trips to EUR, and there is no conversion policy.
- `listTripMemberPrincipals` also chunks `IN` lists below D1's 100-bound-parameter limit, so cross-trip balance reads are not capped at 100 trips or 100 claimants.

### Trip balance endpoint (implemented 2026-12-07)

- `balance.getTrip` is available to any active trip member and consumes only confirmed receipts: each receipt is split with `splitReceipt` (ADR-0003) and its payment shares supply `paidCents`; drafts are ignored.
- Member-keyed paid/owed amounts are mapped to effective principals with `listTripMemberPrincipals` + `toPrincipalContributions`, then `buildBalances` and `simplifyDebts` produce net positions and suggested transfers.
- `unclaimedCents` is reported separately; suggested transfers only cover claimed amounts, so `DebtSummary.unallocatedCents` equals the unclaimed bucket.
- The response keys each principal by one representative per-trip member id (preferring the active row) instead of exposing principal ids. A guest→account merge or an unresolved conflict therefore appears once.
- Recorded settlements are not applied yet; the endpoint reports `settlementsRecorded` so the client can warn that figures are receipt-derived only.
- Stored confirmed data that no longer reconciles, or whose payment shares do not match the receipt total, fails closed instead of producing a balance.

## Consequences

- Deterministic, cheap (`O(n log n)`), and easy to test against conservation invariants.
- The principal mapping is implemented and tested, including one principal with different member ids across two trips, removed guest memberships, and unresolved conflict rows that point at an account member. Duplicate and unknown member links are rejected rather than silently mis-aggregated.
- Guest→account merges are resolved at read time; the merge still leaves removed and conflicting rows on the guest principal, so `listTripsForPrincipal` follows the merge audit and returns one membership per trip. This keeps history visible without rewriting financial rows. If both rows of an unresolved conflict claim the same item, the person can still be allocated twice until the conflict is resolved.
- Payer attribution is persisted as receipt payment shares (ADR-0012); `buildBalances` still accepts paid/owed amounts, and `balance.getTrip` now derives them from persisted shares and confirmed claims.
- **Not** a minimal-transfer solution. Minimising the number of transfers is a combinatorial problem; the greedy result is a good, explainable approximation and must not be described as optimal.
- Cross-trip aggregation can produce a transfer between two people who never shared a single trip. That is intended (it reduces total transfers) but the product must allow it.
- **Currency is not part of the function signature.** Callers must not pass contributions from trips in different currencies. Resolved for the MVP by ADR-0006: only EUR trips can be persisted, so all contributions are EUR; this signature must gain an explicit currency before any other currency is introduced.

## Alternatives Considered

- **Minimum-transfer optimisation (integer programming / flow formulation):** deferred; materially more complex, and the practical gain over greedy matching on small groups is marginal.
- **Pairwise proportional settlement (everyone pays everyone):** rejected; produces up to `n(n-1)/2` transfers.
- **No simplification:** rejected; defeats the multi-trip value proposition.

## Related

- ADR-0001 — integer cents and the open currency question
- ADR-0003 — receipt split semantics that produce the net positions
