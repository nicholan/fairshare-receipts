# ADR-0007 — Anonymous-first principals with optional accounts and passwordless sign-in

- **Date:** 2026-12-01
- **Status:** Accepted for the identity model; auth implementation, provider, and session policies remain open

## Context

FairShare Receipts must be usable from a mobile browser, an installed App Store app, and a desktop browser. Requiring an account before a group can split a receipt would block the primary flow, so anonymous use is a first-class path. Some users will still want their trips on more than one device, which only an account can provide.

Product requirements:

- full anonymous use, with an account as an optional upgrade;
- account creation and sign-in with social login or an email magic link;
- no password registration, password storage, or password reset;
- the same account works across web and native clients.

The database schema is deliberately identity-agnostic (`trip_members` are opaque participants) and no authentication code exists yet. This ADR decides the model so the schema, query layer, and endpoints can be built against it.

## Decision

### Principals

- Every participant is a **principal**: either a **guest** (anonymous, scoped to one browser or installed app) or an **account** (global across devices).
- `trip_members` binds a membership to a principal. The membership id stays opaque; authorization resolves session → principal → membership → trip.
- Guests are created lazily on the first trip action. Anonymous use never requires an email address or social identity.

### Optional account, in-place upgrade

- Creating or joining a trip as a guest issues a session for a guest principal and grants the full product experience.
- Creating an account from a guest session **upgrades the same principal in place** (kind guest → account), preserving every membership without a data migration.
- Signing in to an existing account from a guest device may transfer that guest's memberships to the account, but only for trips where the account does not already have a membership. Conflicts are surfaced for the user to resolve; memberships are never merged silently.
- Anonymous continuity is per browser or per installed app. Clearing site data or app storage loses guest access. An account created from a guest session captures that guest's memberships; guest memberships on another device are only attached when that device's session signs in. The UI must explain this.

### Passwordless sign-in

- Supported methods: OAuth / OIDC social login and email magic links. There is no password credential, password reset, or password storage.
- Initial social providers: Google and Apple. Sign in with Apple is required for App Store distribution when other third-party social logins are offered; verify the current App Store Review Guidelines (4.8) before shipping. The identity table is provider-generic, so more providers can be added without a schema change.
- OAuth uses the authorization-code flow with PKCE, `state`, and `nonce`. The server validates issuer, audience, signature, and expiry. Client secrets and provider keys stay server-side.
- Magic links are single-use, short-lived, stored only as hashes, invalidated on use, and rate-limited per email and IP. Responses never reveal whether an account exists. A magic-link token is exchanged server-side for a session; it is not a long-lived credential in a URL.

### Identity linking

- `auth_identities` maps `(provider, subject)` to a principal. Sign-in finds or creates the account for that verified identity.
- Accounts are not linked automatically by email. Auto-linking on a matching email is an account-takeover vector; linking an additional provider happens explicitly while signed in.
- A guest upgrade attaches the provider identity to the upgraded principal.

### Sessions

- Sessions use opaque, high-entropy random tokens stored server-side as SHA-256 hashes. The raw token exists only on the client.
- Web clients receive an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. Native clients store a bearer token in OS secure storage. Both resolve to the same `sessions` row.
- Sessions are revocable, expire, and are rotated on privilege changes (guest upgrade, sign-in, provider linking). Expiry and absolute lifetime are configuration, not schema.
- Every protected request resolves the principal server-side. Client-supplied ids, roles, or ownership claims are never trusted.
- Cookie-authenticated mutations require origin / CSRF protection; bearer tokens must never be logged or placed in URLs.

### Authorization

- Authorization is membership-scoped: a principal may read or modify only the trips, receipts, items, claims, and settlements of trips where it has a `trip_members` row. The host flag grants trip administration.
- Join codes are capability-to-join only, are rate-limited, and do not grant access once a membership exists. Whether hosts can rotate or disable codes is follow-up work.

### Logical data model

- `principals` — `id`, `kind` (`guest` | `account`), `created_at`.
- `accounts` — 1:1 with an account principal: nullable `email`, `email_verified_at`, timestamps.
- `guests` — 1:1 with a guest principal: timestamps.
- `auth_identities` — `principal_id`, `provider`, `subject`, nullable email; unique `(provider, subject)`.
- `sessions` — `principal_id`, unique `token_hash`, `created_at`, `expires_at`, `last_seen_at`, `revoked_at`.
- `login_tokens` — email, unique `token_hash`, purpose, `expires_at`, `consumed_at`, timestamps.
- `trip_members` — add `principal_id`; existing membership ids remain.
- The migration must account for existing local rows (there is no production data yet).

### Privacy

- Emails, OAuth subjects, and IP-derived rate-limit data are PII: minimize them, document retention, and keep them out of logs.
- Account deletion, guest cleanup, and the fate of memberships owned by a deleted account must be defined before accounts ship.

## Consequences

Benefits:

- The primary flow works with no signup, and upgrading to an account is lossless for the current device.
- One local authorization model covers anonymous and account users, web and native.
- Server-side sessions give revocation and rotation without JWT key management.
- Provider-neutral identities keep vendor lock-in low.

Costs and follow-ups:

- Six identity tables / relations plus a migration; every protected endpoint gains a session lookup and a membership check.
- Magic links need a transactional email provider and deliverability work (SPF / DKIM / DMARC, abuse handling, cost).
- Social login needs OAuth client registration for Google and Apple, deep link / universal link configuration, and App Store review evidence for Sign in with Apple.
- Web cookie sessions require a same-site origin strategy or credentialed CORS; native flows require secure storage and app-link handling.
- Guest-to-account merge conflicts need a concrete UX.
- Self-hosted auth is security-critical and must use vetted libraries and patterns; the implementation choice is recorded separately.

## Alternatives Considered

- **Passwords:** rejected by product requirement, and they add breach, credential-stuffing, and reset burden.
- **Required accounts:** rejected; they block the anonymous first-use flow.
- **Per-trip capability tokens only:** rejected as the sole model; workable for access but gives no cross-trip guest identity and an awkward account upgrade. Per-trip tokens could still be added later as sharing links.
- **Stateless JWT sessions only:** rejected; revocation and rotation are harder and key management is another failure mode.
- **Automatic account linking by email:** rejected; unverified email matching enables account takeover.
- **Managed identity provider from day one:** not rejected outright. Whether OAuth / magic-link mechanics and credential storage are self-hosted or delegated is deferred to ADR-0008; any provider must still map to local principals and this ADR's authorization rules.

## Open Questions

- Self-hosted vs managed auth implementation (ADR-0008), including the transactional email provider.
- Session durations, sliding vs absolute expiry, and device / session limits.
- Web / API origin topology and cookie scope.
- Guest merge UX for existing accounts and conflict resolution.
- Account deletion, guest data retention, and settlement / membership history.
- Additional social providers beyond Google and Apple.
- Join-code rotation, revocation, and rate-limit policy.

## Related

- ADR-0003 — receipt split semantics that authorization protects
- ADR-0004 — settlements recorded against trip members
- ADR-0005 — extracted candidates require review by an identified member
