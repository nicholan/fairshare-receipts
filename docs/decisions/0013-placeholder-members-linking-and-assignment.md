# ADR-0013 — Placeholder members, host-approved/per-member invites, recovery linking, and item assignment

- **Date:** 2026-12-07
- **Status:** Accepted (implemented 2026-12-08)
- **Supersedes:** the placeholder deferral in ADR-0010 (not its host/session rules)

## Context

ADR-0010 deferred pre-join participants because there was no secure way to hand
a named placeholder to a later participant: a null `principal_id` broke the
membership/identity invariant, and an unowned guest principal had no claim
mechanism. The product now needs three related capabilities:

- plan a trip and create receipts before everyone joins, with the host naming
  participants and assigning items to them;
- recover a guest member who lost their local session by linking the new
  membership to the old one;
- let the host or a member rename a membership.

The existing model already has the building blocks: guest/account principals,
merge-aware `listTripMemberPrincipals`, `trip_members.merged_into_member_id`,
append-only `item_claim_events`, and confirmed-only balances.

## Decision

### Placeholder members

- The host creates a placeholder member with a display name. A placeholder is a
  normal `trip_members` row backed by a **non-authenticating guest principal**
  (`principals.kind = 'guest'`, no session, no auth identity) and marked with a
  new `trip_members.placeholder` flag.
  `principal_id` stays non-null, so ADR-0010's membership invariant and the
  principal-keyed balance path remain intact; the unique
  `(trip_id, principal_id)` index still applies.
- Placeholders appear in trip detail with an `isPlaceholder` flag, can hold
  payment shares, and can receive item claims after confirmation. They cannot
  authenticate, so only the host can rename them; no self-service action is
  possible.
- Host-created members are bounded (50 per trip) and rate-limited. Placeholder
  principals have no sessions, so they can never be used for API access.
- New members are host-only. "Receipt creator" remains a per-receipt
  capability and does not grant membership or identity-linking authority.

### Two invite modes

- **Offline by default.** A placeholder can be used immediately for item
  assignment, payment shares, and balances without joining or claiming. The
  host, or anyone else in the trip, must never wait for a placeholder to
  activate; claiming is an optional future step.
- **Generic join code + host approval.** A joiner using the trip's join code
  joins normally (a new member row). They may select a placeholder, which
  creates a pending `member_link_requests` row; the host lists and approves or
  denies it. Approval performs the link/merge described below. Until then the
  joiner is an ordinary new member; the placeholder's financial history is not
  transferred.
- **Per-member invite code.** The host creates a single-use, six-character code
  for a guest-backed member, using the same 32-character unambiguous alphabet as
  join codes. Only a SHA-256 hash is stored, with `expires_at` (10 minutes),
  `used_at`, and revocation. For a placeholder, presenting the code claims it;
  for an already-claimed guest member, it moves that membership to the new guest
  principal (trip-scoped recovery). Account-backed and host members are
  rejected. ADR-0015 covers the separate full-account guest device token.
  - The six-character space (32⁶ ≈ 1.1 × 10⁹) is paired with a **10-minute
    expiry** and the existing per-IP join rate limit. A host-shared invite is
    used within minutes, so a short window is a better trade-off than asking
    people to paste a 43-character token. The code is never reusable.
  - The host UI shows the code and a native Share action; the joiner's invite
    card needs no display name because the placeholder is already named.
- `trip.join` accepts exactly one credential: the six-character `code`, or a
  `memberInviteCode`. A display name is required with the generic code and
  optional with a personal invite. `linkMemberId` is only valid with the
  generic code. Both modes return the same trip detail once linked; a pending
  request does not block ordinary membership.

### Linking and merging

Linking is host-only (approval or token-validated), audited, and idempotent.

- **Joiner has no membership in the trip:** reassign the placeholder row's
  `principal_id` to the joiner's principal, clear `placeholder`, and delete the
  unused placeholder principal. The member id, claims, payment shares, and
  receipt-creator references are preserved.
- **Joiner already has a member row (generic join or recovery):** merge the
  source row into the target in one D1 batch:
  - dedupe item claims into the target (composite primary key allows
    `onConflictDoNothing`), then remove source claims;
  - sum payment shares per receipt into the target and remove source shares;
  - reassign `receipts.created_by_member_id`;
  - set the source row's `merged_into_member_id` to the target and mark it
    hidden from the active member list;
  - append a `member_link_events` row (source, target, actor, kind, timestamp).
    Historical `item_claim_events` remain immutable; they already identify the
    source member and actor.
- A placeholder can only be linked once. A link target must be an active,
  non-placeholder membership in the same trip.
- **Recovery** uses the same operation: the host links the orphaned **guest**
  membership to the new membership. Account memberships cannot be linked this
  way; they recover through Supabase sign-in. The orphan and target must be
  distinct.

### Item assignment

- Claims remain self-service for ordinary members and still require a
  **confirmed** receipt. The host, or a receipt creator when
  `claim_moderation_mode = host_and_receipt_creator`, may additionally assign a
  claim to any active member, including a placeholder:
  `claim.assign({ itemId, memberId, claimed })`.
- Draft claims are not introduced. The planning flow is: add placeholder
  members, create the receipt, set payment shares, confirm, then assign items.
  This avoids losing claims when a draft's items are replaced.
- Assignment is idempotent, audited with the existing `claimed` action where
  `actor_member_id` is the assigner (and with `moderated_removed` for
  removals). The existing claim event action set does not need a new value.
- Assignment follows the same settlement freeze as other claim writes.

### Rename (implemented 2026-12-07)

- Host can rename any active, non-merged member; a member can rename themself.
  Placeholders are host-only.
- Display name is trimmed, 1–40 characters, not unique. It is display data, not
  identity or authorization data. Removed members cannot be renamed.
- Rename does not touch financial rows, balances, or member ids.

### Balances and quick split

- Placeholder principals participate in balances like any guest principal.
  After a link/merge, paid/owed attribution follows the joiner's principal;
  existing balance tests extend to placeholder and merge cases.
- The single-receipt "quick split" is a **local-first calculator**: the user
  creates local participant names, assigns items, and sees per-person totals
  and unclaimed money using the shared `splitReceipt` helpers. It creates no
  trip, principal, receipt, or server state.
- ADR-0014 adds an explicit, optional "Save to account history" action that
  stores a non-authoritative snapshot owned by the caller's principal. The
  calculator itself still works without saving and remains outside the trip
  financial model. Guest snapshots move to the account on a guest→account
  merge.

## Implementation status (2026-12-08)

- Migration `0005` adds `trip_members.placeholder`, `member_invites`,
  `member_link_requests`, and `member_link_events`.
- Backend implemented: host placeholder creation, per-member invite code
  creation (hashed, single-use, 10-minute expiry), invite-code join with
  principal reassignment or row merge, generic-code link requests with host
  approval/denial, host-only guest recovery linking, post-confirmation
  `claim.assign`, `isPlaceholder` in the trip member DTO, and `member_link_events`
  audit.
- Mobile implemented: a dedicated Members page with Receipts / Balances /
  Members bottom tabs, host add-member form, per-placeholder invite generation
  with a native Share action, pending link-request approval/denial, and a
  two-card join screen (trip code with display name; personal invite without a
  name). The receipt review screen now has a host/enabled-creator item
  assignment panel backed by `claim.assign`. The generic-code join screen
  lists unclaimed placeholders from `trip.getJoinPreview`; selecting one sends
  `linkMemberId` and creates a pending request for host approval.
- The single-receipt quick-split calculator is implemented as a local-first
  screen: local people, items, per-item assignments, tax/tip, per-person totals,
  and the unclaimed bucket, all via `splitReceipt`. ADR-0014 adds optional
  account-scoped history saving; the calculator works without it.
- Host recovery is complete: `trip.listRecoveryCandidates` supplies old guest
  sources and new-member targets (hosts and placeholders excluded), and the
  Members page links them through `trip.linkMember` after a destructive-action
  confirmation. A separate merge-placeholder action handles someone who joined
  as a new member without selecting their placeholder.
- Guest device links, recovery, and account merging passed device smoke on
  2026-12-08. No ADR-0013 functionality is outstanding.

## Consequences

- Migration `0005` adds `trip_members.placeholder`, `member_invites`,
  `member_link_requests`, and `member_link_events`; claim event actions are
  unchanged. Existing members backfill `placeholder = false`.
- `member_invites` stores a six-character personal code's hash; the generic
  trip join code also remains six characters, but personal codes expire after
  10 minutes and are single-use.
- New procedures: `trip.addMember`, `trip.renameMember`,
  `trip.createMemberInvite`, `trip.getJoinPreview`,
  `trip.listMemberLinkRequests`, `trip.resolveMemberLinkRequest`,
  `trip.listRecoveryCandidates`, `trip.linkMember`, and `claim.assign`;
  `trip.join` gains `memberInviteCode` and `linkMemberId`.
- Trip member DTOs gain `isPlaceholder`; pending generic-code link requests are
  visible to the host on the Members page.
- Balances, receipt claims, payment-share validation, and membership
  authorization must treat placeholders as active members without granting
  them authentication.
- Tests must cover host-only member creation, placeholder listing, invite
  hashing/expiry/single-use/revocation, generic-code approval and denial,
  invite auto-link, principal reassignment, ref transfer/dedupe/summing,
  recovery (guest-only, account denied), rename authorization, assignment
  authorization and audit, settlement freeze, and balance attribution before
  and after linking.
- Legacy null-principal rows are not reinterpreted as placeholders.

## Alternatives Considered

- **Null `principal_id` placeholders.** Rejected: it violates the post-identity
  membership invariant, needs changes in every principal/balance query, and
  fails closed in existing code.
- **Self-selected placeholder merging from the join code.** Rejected: anyone
  with the join code could absorb another member's claims, payment shares, and
  balances. Approval or a per-member token is required.
- **Pre-confirmation draft claims.** Rejected: draft item replacement deletes
  items and would orphan or silently drop claims; post-confirmation assignment
  fits the existing gates.
- **A separate quick-split backend.** Rejected: a local calculator
  delivers the single-bill use case without new trip joins or
  identity semantics.

## Related

- ADR-0007/0008 — identity, local sessions, guest/account merge
- ADR-0010 — host-derived trip creation and the deferred placeholder decision
- ADR-0012 — payment shares and claim moderation
- ADR-0004 — principal-keyed balances
