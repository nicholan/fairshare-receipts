# ADR-0011 — Join-code redemption, exposure, rotation, and reactivation

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

ADR-0007 decided the join-code shape and policy: six characters from an
unambiguous alphabet, a 30-day expiry, host rotation, a global per-code failure
limit, a per-IP attempt limit, and plaintext storage for host re-display. The
trip slice created and stored a code but deliberately did not expose it or
implement redemption.

The schema already has `trips.join_code_expires_at`,
`trips.join_code_failed_attempts`, and `trips.join_code_locked_until`. A wrong
code cannot identify a trip row, so a failed lookup cannot update that trip's
failure counters. Brute-force protection therefore has to live in the disposable
`rate_limits` table, keyed by a hash of the submitted code, with the trip
columns reserved for a future host/code lock policy.

## Decision

- **Expiry.** A code is valid for 30 days from creation or rotation. A null
  expiry (a pre-policy row) is treated as invalid; the host must rotate it.
- **Host-only exposure.** `trip.getJoinCode` is a host-only query returning
  `{ code, expiresAt }`. A non-member gets `not_found`; an active non-host member
  gets `forbidden`. The code is never part of `trip.get`, `trip.list`, or
  `trip.create`.
- **Rotation.** `trip.rotateJoinCode` is a host-only mutation. It generates a new
  code, resets the expiry to 30 days, clears the failure counters and lock, and
  returns the new code/expiry. The old code is invalid immediately; no grace
  period.
- **Redemption.** `trip.join` accepts a normalized code (trim + uppercase) and a
  display name. Nonexistent, expired, locked, and rate-limited code attempts all
  return the same `not_found` domain result with the message "That join code is
  not valid or has expired." This avoids a code-existence/expiry oracle.
- **Rate limits.** Attempts are checked in this order:
  1. Per client IP: 20 attempts per 10 minutes. Exceeding it returns
     `rate_limited` with `retryAfterSeconds`.
  2. Per submitted code: 100 attempts per 10 minutes, stored as a hash in
     `rate_limits`. Exceeding it returns the generic invalid-code result, not a
     distinct rate-limit response.
     The per-code limiter is attempt-based rather than failure-only because a failed
     lookup cannot identify a trip row. This is stricter than a failure counter and
     is accepted for the MVP. The rate-limit identifier is HMAC-hashed when
     `RATE_LIMIT_PEPPER` is configured, as with the auth limiter.
- **Membership outcome.** If the caller already has an active membership, join is
  idempotent and returns the trip detail. If the caller has a removed membership
  for the same `(trip_id, principal_id)`, it is reactivated: `removed_at` is
  cleared, `display_name` is updated, and `is_host` is preserved. A new
  membership is non-host. No membership is created with a null principal.
- **Merged guest history is not rewritten.** Join looks up the caller's own
  principal membership. If the account has no row but a removed/merged guest
  row exists, a new account row is created rather than changing historical
  `principal_id` values. This is consistent with ADR-0004/0007 and leaves a
  possible history duplicate for the conflict-resolution work to address.
- **Response.** A successful join returns the same `TripDetail` DTO as
  `trip.create`/`trip.get`; the join code is not echoed.
- **No migration.** The existing trip and member columns are sufficient. The
  `join_code_failed_attempts` and `join_code_locked_until` columns are honored
  when set (a future host lock or manual intervention) but are not written by
  this flow.

## Consequences

- A host can display, share, rotate, and re-display a code; codes expire after
  30 days.
- Invalid and expired codes are indistinguishable to a client. This protects
  code existence but gives the joiner only "invalid or expired" copy.
- A per-code attempt limit can deny legitimate joins while an attacker targets a
  known code, for at most the 10-minute window. The per-IP limit reduces the
  attack rate, and the host can rotate after the window.
- Removed members can rejoin and regain their previous host flag if they were a
  host; host transfer/removal policy remains follow-up work.
- Merged guest rows are not repaired on join. Conflict history and same-item
  duplicate claims remain open.
- The rate-limit table grows with join attempts but is cleaned hourly like the
  auth limiter.

## Alternatives Considered

- **Failure-only per-code counter on the trip row.** Rejected: a wrong code
  cannot be tied to a trip row, and updating counters only after a successful
  lookup does not prevent guessing.
- **No per-code limiter, per-IP only.** Rejected: it does not satisfy ADR-0007's
  global per-code protection and allows distributed guessing at one code.
- **Distinct `invalid_code`/`expired_code`/`rate_limited` responses.** Rejected
  for unauthenticated code attempts; they reveal whether a code exists or is
  merely expired.
- **Expose the code in `trip.get`.** Rejected: every member would receive a
  capability they do not need; a host-only query keeps the capability surface
  small.
- **Rewrite a removed merged guest row to the account on join.** Rejected: it
  rewrites historical principal attribution and conflicts with the merge audit
  decision.
- **Automatic rotation after expiry.** Rejected for now: rotation is an explicit
  host action and invalidates a shared code.

## Related

- ADR-0007 — anonymous-first identity, join-code policy, and merge semantics
- ADR-0008 — local sessions and CSRF/origin protection
- ADR-0009 — tRPC contract package and error vocabulary
- ADR-0010 — trip creation and deferred placeholders
