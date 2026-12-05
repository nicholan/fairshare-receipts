# ADR-0010 — Trip creation derives the host from the session; placeholders deferred

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

`tripCreateInputSchema` was written before the identity model landed. It accepts
a required `hostName` display name and optional `participantNames` invite
placeholders. The identity model now makes the authenticated principal the
authorization key.

`trip_members.principal_id` is nullable only so migration `0001` could backfill
pre-identity rows. New membership code must always set it: the query layer
fails closed on a null principal, and merge/balance attribution depends on one
principal per membership row. There is no claim token, invitation secret, or
placeholder-to-principal handoff design in the repository, so a
`participantNames` entry cannot be persisted as a membership without inventing
an identity model during the trip endpoint work.

The handoff also records that the trip-creation contract is pre-identity and
must be reconciled before the first trip endpoint.

## Decision

- The trip create input is exactly `{ name, currency, hostName }`. It is a
  strict Valibot object: unknown fields, including a legacy
  `participantNames`, are rejected with `bad_request` rather than silently
  ignored.
- The host is derived from the authenticated local session. `hostName` is a
  display name and never an identity or authorization input. The host
  membership stores the session principal, `isHost: true`, and the current time.
- The trip and host membership are inserted atomically with a D1 `batch`.
  Every new membership row has a non-null `principal_id`.
- A join code is generated with the existing shared `createJoinCode` helper and
  stored. It is not exposed in this increment because the join/redemption
  policy (expiry, lockout, rotation, and who may view the code) is not decided.
- Invite placeholders are deferred. A future design must add an explicit
  placeholder/claim handoff and the schema it needs; it must not insert
  null-principal memberships or silently drop the field.

## Consequences

- Creating a trip produces exactly one member: the authenticated host.
- The shared `TripCreateInput` type and its tests change. There is no deployed
  client or endpoint using `participantNames`, so this is a pre-consumer
  contract change.
- Joining by code, inviting named participants, and reactivating removed
  members remain separate follow-up work. They will need a documented policy
  and tests.
- No database migration is required for this decision; the existing tables and
  unique join-code index are sufficient.
- Trip-creation abuse controls (rate limits) remain follow-up work; the tRPC
  mount gets a body-size limit in this increment.

## Alternatives Considered

- **Create placeholder members with `principal_id = null`.** Rejected: it
  violates the post-migration membership invariant, makes balance attribution
  fail closed, and is not supported by the query layer.
- **Create a guest principal for each placeholder.** Rejected for now: there is
  no secure way for a later participant to claim a specific placeholder, so the
  rows would be unowned identities rather than invitations.
- **Keep `participantNames` in the schema and reject only non-empty values.**
  Rejected: it leaves an ambiguous public field and invites clients to send
  data the server cannot honour.
- **Implement a full invitation/claim-token model in this increment.**
  Rejected: it is a separate identity and join-code design, larger than the
  trip shell and not needed to prove the first domain flow.

## Related

- ADR-0007 — anonymous-first identity and membership authorization
- ADR-0008 — Supabase verification and local D1 sessions
- ADR-0009 — tRPC contract package and trip procedures
