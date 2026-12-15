# Architecture Decision Records

An Architecture Decision Record (ADR) captures a decision that should remain understandable after the original discussion or coding session is gone.

## Index

| ADR                                                            | Decision                                                                                                                   | Status                                              |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [ADR-0001](0001-integer-cents.md)                              | Money is represented as branded integer cents                                                                              | Accepted                                            |
| [ADR-0002](0002-largest-remainder-allocation.md)               | Indivisible amounts use largest-remainder allocation with deterministic tie-breaking                                       | Accepted                                            |
| [ADR-0003](0003-receipt-split-semantics.md)                    | Even item claims, proportional extras, explicit unclaimed bucket                                                           | Accepted                                            |
| [ADR-0004](0004-debt-simplification.md)                        | Greedy max-creditor/max-debtor debt simplification, not minimal-transfer optimisation                                      | Accepted                                            |
| [ADR-0005](0005-receipt-extraction-contract.md)                | One provider-neutral extraction contract with an arithmetic review gate                                                    | Accepted (contract); parser/OCR implemented         |
| [ADR-0006](0006-eur-only-currency.md)                          | EUR-only currency policy with required, explicit currency                                                                  | Accepted                                            |
| [ADR-0007](0007-anonymous-first-identity.md)                   | Anonymous-first principals with optional passwordless accounts                                                             | Accepted (model); implementation ADR-0008           |
| [ADR-0008](0008-supabase-auth-local-sessions.md)               | Supabase Auth verifies credentials; local D1 sessions stay authoritative                                                   | Accepted                                            |
| [ADR-0009](0009-trpc-contract-package.md)                      | tRPC domain transport through a pure contract package with a type-only client surface                                      | Accepted                                            |
| [ADR-0010](0010-trip-creation-host-and-placeholders.md)        | Trip creation derives the host from the session; invite placeholders are deferred                                          | Accepted                                            |
| [ADR-0011](0011-join-code-policy.md)                           | Join codes expire in 30 days, are host-only, rotatable, rate-limited, and reactivate removed members                       | Accepted                                            |
| [ADR-0012](0012-payer-shares-and-claim-moderation.md)          | Receipt create/get/confirm, payment shares (one or more payers), self-service item claims, host/creator moderation         | Accepted (settlement freeze superseded by ADR-0016) |
| [ADR-0013](0013-placeholder-members-linking-and-assignment.md) | Placeholder members, host-approved and per-member invitations, recovery linking, post-confirmation assignment, rename      | Accepted (implemented 2026-12-08)                   |
| [ADR-0014](0014-quick-split-history.md)                        | Quick splits stay local-first; an explicit save stores an account-scoped, non-authoritative snapshot                       | Accepted                                            |
| [ADR-0015](0015-guest-device-links-and-recovery.md)            | Guest device links create concurrent sessions; host recovery relinks one trip member; remote session revocation is durable | Accepted (implemented 2026-12-08)                   |
| [ADR-0016](0016-settlement-ledger-and-voids.md)                | Recorded settlements are an applied, voidable ledger; the ADR-0012 settlement freeze is retired                            | Accepted (implemented 2026-12-08)                   |
| [ADR-0017](0017-server-side-google-vision-ocr-upload.md)       | Server-side Google Vision OCR with private R2 scans and a provider-neutral observation contract                            | Accepted (implemented 2026-12-15)                   |
| [ADR-0018](0018-receipt-review-draft-and-scan-attachment.md)   | Deterministic receipt parsing into a non-authoritative review draft, plus guarded scan attachment on receipt creation      | Accepted (implemented 2026-12-15)                   |
| [ADR-0019](0019-mobile-receipt-capture-and-review-prefill.md)  | Expo mobile capture, client-side JPEG preparation, and scan prefill/handoff through the existing review editor             | Accepted (implemented 2026-12-15)                   |

## Conventions

- Records are named `NNNN-short-slug.md` with a sequential number that is never reused.
- `0000-template.md` is the template and is not itself an ADR.
- Reference related records by number in the ADR body and update the index above when adding one.

## When to Create or Update an ADR

Create an ADR when a change materially affects architecture, package boundaries, persistence, security, domain invariants, public contracts, or an important trade-off.

Do not create an ADR for every implementation detail or routine refactor. If a decision is reversed, preserve the old ADR and mark it superseded by the newer record rather than silently rewriting history.

Use [0000-template.md](0000-template.md) for new records. Keep the decision concise and include the date, status, context, decision, consequences, and alternatives when relevant.
