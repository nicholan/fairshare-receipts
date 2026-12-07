# FairShare Receipts — Architecture

> **Status:** Baseline updated 2026-12-05 after ADR-0012 was accepted and the server-first payment-share, self-service claim, moderation-setting, and claim-audit slice landed. Verify implementation details against source code, package manifests, Drizzle configuration, and Worker configuration before relying on anything not explicitly marked **Implemented** here.

**Status labels used in this document**

- **Implemented** — present in the repository and verified by reading the code or running the documented checks.
- **Decided** — recorded in an ADR under `docs/decisions/`; implemented or being implemented.
- **Next phase** — agreed direction for the upcoming phase; not implemented yet.
- **Open** — undecided. Do not treat it as current behaviour, and do not resolve it silently in code.

## Implementation Snapshot (verified 2026-12-05)

Verified by reading the repository and running `bun run lint` (185 files clean), `bun run typecheck` (5/5 workspaces pass on Bun 1.4.5 / Node 26.14.0), and `bun run test` (322 passing tests: 113 shared, 42 tRPC contract, 125 API, 42 mobile). The web export passes. A manual web smoke test on 2026-12-05 verified guest trip creation, guest→Google account merge, sign-out cache clearing and re-login, host invite display, and cross-browser join by code; native/device, magic-link, and CAPTCHA flows remain unverified.

| Area                                  | State                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root tooling                          | Implemented                               | Bun 1.4.5 workspaces; scripts `lint`, `lint:fix`, `format`, `test`, `typecheck` in `package.json`                                                                                                                                                                                                                                                                                                                                                                            |
| Money, parsing, allocation            | Implemented                               | `packages/shared/src/money.ts`, `allocate.ts` (ADR-0001, ADR-0002)                                                                                                                                                                                                                                                                                                                                                                                                           |
| Receipt split and debt simplification | Implemented                               | `packages/shared/src/split.ts`, `debts.ts` (ADR-0003, ADR-0004)                                                                                                                                                                                                                                                                                                                                                                                                              |
| Shared Valibot contracts              | Implemented                               | `packages/shared/src/schemas/` (ADR-0005); trip summary/detail DTOs, receipt create/update/list/detail contracts, payment-share and claim contracts, moderation setting, and API error info are shared with tRPC                                                                                                                                                                                                                                                             |
| Shared tests                          | Implemented                               | 6 `bun:test` files, 116 passing tests covering money, allocation, split, debts, principal-keyed contribution mapping, schemas, receipt create/update/list/detail and reconciliation, payment shares, claims, join contracts, and auth contracts                                                                                                                                                                                                                              |
| tRPC contract tests                   | Implemented                               | 2 `bun:test` files, 51 cases in `packages/trpc` for auth, input/output validation, join results, receipt create/get/list/update/confirm, payment shares, self-claims, moderation, not-found/forbidden/conflict mapping, retry metadata, error vocabulary, and package purity                                                                                                                                                                                                 |
| API tests                             | Implemented                               | 11 Vitest files, 131 cases against local D1 with `@cloudflare/vitest-plugin`; JWT verification, exchange, sessions, rate limits, cleanup, authorization, trip/receipt reads, merge-aware attribution, chunking, receipt gate, receipt create/get/list/update/confirm, draft share reset, atomic confirmation, trip tRPC procedures, join/rotation/reactivation, payment shares, self-claims, moderation, claim audit, settlement freeze, strict input, and origin protection |
| Mobile tests                          | Implemented                               | 11 `bun:test` files, 49 cases for redirect construction, callback planning, CAPTCHA allowlist, UTF-8 chunking, the local-session wrapper, tRPC URL/error mapping, join error copy, join-code input normalization, receipt draft parsing/validation, retry policy, and query-cache defaults                                                                                                                                                                                   |
| API HTTP surface                      | Implemented (auth + domain tRPC)          | `apps/api/src/app.ts` exposes `/auth/exchange`, `/auth/session`, `/auth/logout`, `GET /`, and `/trpc` with trip create/list/get/join, host join-code get/rotate, host claim-moderation update, receipt create/get/list/update/confirm, receipt payment-share set, self-service claim toggle, and claim moderation; no balance or settlement endpoints yet                                                                                                                    |
| tRPC transport                        | Implemented                               | `packages/trpc` owns the pure router/context/error formatter; `apps/api` mounts it with `fetchRequestHandler`; mobile imports only the type and uses `httpLink` + TanStack Query (ADR-0009)                                                                                                                                                                                                                                                                                  |
| Cloudflare configuration              | Implemented (binding level)               | `apps/api/wrangler.jsonc`: D1 `DB` (`fairshare-db`), R2 `RECEIPTS` (`fairshare-receipts`), observability enabled, hourly cleanup cron; `AI` binding commented out                                                                                                                                                                                                                                                                                                            |
| Workers binding types                 | Implemented                               | `apps/api/worker-configuration.d.ts` generated by `wrangler types`; `env.DB` and `env.RECEIPTS` are typed                                                                                                                                                                                                                                                                                                                                                                    |
| Mobile app                            | Implemented (auth + trips)                | Expo Router auth routes and trip list/create/detail/join screens plus host invite display/rotation; Supabase PKCE auth, local-session bootstrap/refresh, SecureStore/HttpOnly cookie, and query-cache clearing on principal changes; manual web smoke verified, native device pending; no receipt, claim, or balance screens                                                                                                                                                 |
| Database package                      | Implemented (schema, migrations, queries) | `packages/db/src/schema.ts` defines fourteen tables; `0000`–`0004` migrations exist and are applied to local D1; `createTripWithHost` inserts the trip and host membership atomically; receipt creation with items, payment-share, claim/audit, and trip-setting writes are implemented                                                                                                                                                                                      |
| Trip/receipt queries and integrity    | Implemented (query layer)                 | Trip/member/receipt reads, receipt/item creation, receipt list summaries, guarded draft replacement, atomic receipt confirmation, merge-aware principal mapping (`principal_merges` and `merged_into_member_id`), `toPrincipalContributions`, D1-safe bound-parameter chunking, payment-share replacement, active-claim reads/writes with append-only audit events, and claim/settlement cross-trip checks                                                                   |
| Identity and authorization            | Implemented (API + client)                | JWKS verifier, local hashed sessions, cookie/bearer transport, CSRF origin checks, rate limits, membership helpers, and hardened mobile client flows; web guest/Google/merge smoke verified, native/device/magic-link/CAPTCHA pending                                                                                                                                                                                                                                        |
| Receipt extraction, balances, UI      | Next phase                                | Receipt create/get/list/update/confirm and mobile create/edit/review/claim screens are implemented; no extraction adapters, upload flow, balance endpoints, settlement writes, or split-payment entry; the split/debt query layer is implemented but not wired to domain endpoints                                                                                                                                                                                           |

## 1. Product Overview

FairShare Receipts helps groups divide shared expenses fairly. The intended product workflow is:

1. A user supplies a receipt photo.
2. An OCR step recognizes text and (where available) its position and confidence in the image.
3. A deterministic parser turns OCR observations into candidate receipt fields and line items.
4. Quality and consistency checks decide whether the candidate is sufficiently complete or needs vision-LLM assistance.
5. Participants review the extracted receipt, then collaboratively claim or split receipt items.
6. The application calculates participant shares and balances.
7. Debts can be simplified across multiple trips to reduce the number of transfers.

OCR, deterministic parsing, and vision-LLM extraction are assistive steps, not authorities. Recognized text, item grouping, amounts, and descriptions can be wrong. All extraction paths must converge on the same validated candidate contract and follow the product's review / approval workflow before extracted data is used for financial allocations.

## 2. Technology Baseline

| Area                              | Technology / responsibility                                                                            | Status                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo tooling                  | Bun 1.4.5 workspaces and root scripts                                                                  | Implemented                                                                                                                       |
| Mobile client                     | Expo + React Native; Expo Router navigation in `apps/mobile`                                           | Implemented (auth and trip screens; no receipt/claim/balance screens)                                                             |
| API runtime                       | Hono on Cloudflare Workers in `apps/api`                                                               | Implemented (auth endpoints, `GET /`, and `/trpc` domain procedures)                                                              |
| API transport                     | tRPC v11 over the Hono fetch handler; `httpLink` on the client                                         | Implemented for domain procedures; `/auth` remains REST (ADR-0009)                                                                |
| Authentication                    | Supabase Auth (credential verification) + local D1 sessions (ADR-0008)                                 | Implemented (API and client)                                                                                                      |
| Relational persistence            | Cloudflare D1 binding `DB`; Drizzle ORM in `packages/db`                                               | Binding, schema, migrations, identity/session queries, trip/member/receipt reads, and payment-share/claim query layer implemented |
| Object storage                    | Cloudflare R2 binding `RECEIPTS`                                                                       | Binding implemented; no read/write code yet                                                                                       |
| Shared contracts and domain logic | TypeScript + Valibot in `packages/shared`; pure tRPC router in `packages/trpc`                         | Implemented (money, allocation, split, debts, principal mapping, trip/payment-share/claim DTOs, extraction contract)              |
| Lint / formatting                 | Biome (`biome.json`), including Markdown and a custom React Native text rule                           | Implemented                                                                                                                       |
| Tests                             | `bun:test` in `packages/shared` and `packages/trpc`; Vitest in `apps/api`; `bun:test` in `apps/mobile` | Implemented; no `packages/db` runner yet                                                                                          |

Do not infer exact package versions, deployment commands, binding names, authentication providers, LLM providers, or test frameworks from this summary. Read the relevant configuration before making changes.

## 3. Monorepo Responsibilities and Boundaries

### `apps/mobile`

Owns the user interface, navigation, device-specific functionality, and client-side interaction flow. It may use shared schemas, domain helpers, and the type-only `@fairshare/trpc` client contract, but it is not a security boundary and must not contain privileged secrets or server runtime code.

### `apps/api`

Owns HTTP entry points, tRPC mounting, runtime service implementations, server-side validation and authorization, Cloudflare-specific integration, and coordination with persistence, object storage, and external extraction services such as OCR / document-AI and the vision LLM. The pure procedure definitions live in `packages/trpc`; `apps/api` owns the Hono, D1, and Cloudflare wiring (ADR-0009).

The API is the authority for protected mutations and persisted financial state. Do not trust client-supplied totals, claims, ownership, or settlement calculations without server-side verification.

### `packages/shared`

Owns reusable TypeScript types, Valibot schemas, and pure domain / mathematical helpers. It must remain platform-agnostic and deterministic. It must not depend on app packages, Cloudflare runtime globals, or database-specific code.

### `packages/db`

Owns Drizzle schema definitions, database queries, and migrations. `src/schema.ts` defines fourteen tables and `drizzle/0000`–`0004` are applied locally. Identity, session, rate-limit, trip/member/receipt read, receipt/item creation, receipt list summaries, guarded draft replacement, atomic receipt confirmation, atomic trip creation, join-code lookup/member add/reactivate/rotation, payment-share replacement, active-claim writes with append-only claim events, claim-moderation setting updates, and cross-trip claim/settlement integrity query helpers are implemented. Settlement writes remain next. Keep persistence-specific concerns here rather than leaking them into the mobile client or pure shared domain package.

### `packages/trpc`

Owns the tRPC v11 router, context ports, procedures, and error formatter. It depends only on `@trpc/server` and `packages/shared`; it must not import `@fairshare/db`, Drizzle, Hono, Cloudflare globals, React, React Native, or application code. The package root is type-only for the mobile client; the runtime router is the `./router` subpath consumed by `apps/api` (ADR-0009).

### Dependency direction

The intended direction is:

- `apps/mobile` may depend on `packages/shared` and, type-only, `packages/trpc`.
- `apps/api` may depend on `packages/shared`, `packages/db`, and the runtime `packages/trpc` router.
- `packages/trpc` may depend on `packages/shared` and `@trpc/server`; it must not depend on `packages/db`, Hono, Cloudflare runtime globals, or application packages.
- `packages/shared` must not depend on application or database packages.
- `packages/db` must not depend on application packages.
- Avoid circular dependencies and direct imports from one application (`apps/*`) into another. The type-only `@fairshare/trpc` import is the documented client-contract exception; it must never become a runtime server import.

Verify actual workspace dependencies before changing package boundaries. A package may have additional dependencies only when there is a clear, documented reason.

## 4. Domain Invariants

### Money

- Represent monetary values used in domain calculations as integer cents.
- Never use binary floating-point values for authoritative financial arithmetic.
- Keep currency identity explicit. Do not combine or net amounts in different currencies without an explicit conversion policy.
- Define deterministic behavior for uneven splits, tax / tip allocation, discounts, and leftover cents. If the current code does not establish a policy, record the open question before implementing a new behavior.
- Check integer range, database representation, and API serialization when changing money-related code.

**Status:** Implemented in `packages/shared` — `src/money.ts` and `src/allocate.ts`; see ADR-0001, ADR-0002 and ADR-0006. Amounts are two-decimal integer cents of the single supported currency, EUR. Currency is required explicitly by the trip and extraction schemas, and non-EUR values are rejected. Uneven splits use largest-remainder allocation with deterministic index tie-breaking; unclaimed amounts are tracked separately rather than redistributed (ADR-0003). `Cents` does not encode currency; multi-currency support is deferred by ADR-0006, and free-text non-EUR marker handling remains open in section 10.

### Receipt extraction

The intended direction is an OCR-first, LLM-assisted pipeline. The exact OCR engine, execution location, parser strategy, and confidence thresholds remain open until evaluated against representative receipts.

**Status:** Next phase. The only implemented piece is the provider-neutral contract and arithmetic reconciliation in `packages/shared/src/schemas/receipt.ts` (ADR-0005). There is no OCR engine, deterministic parser, quality gate, LLM adapter, or receipt corpus in the repository yet. The bullets below describe the intended design, not current behaviour.

- OCR recognizes text and, where supported, returns line / word geometry and confidence. Preserve this information when it helps associate item descriptions, quantities, and prices.
- A deterministic parser should handle straightforward receipt structures and locale-aware values where practical. It should produce candidate receipt fields and line items, not trusted facts.
- Parse monetary text exactly and convert it to integer cents without a binary floating-point intermediate. Do not guess a missing currency or silently choose between ambiguous decimal / thousands separators.
- A quality gate should consider more than raw OCR confidence: image quality, critical-field confidence, parser completeness, ambiguous item / price associations, and arithmetic or domain consistency.
- A failed arithmetic check is a signal for review or LLM assistance, not automatic proof of OCR failure. Discounts, deposits, taxes, coupons, fees, rounding, and receipt-specific conventions can legitimately affect totals.
- Use the vision LLM as a fallback or targeted assistant for poor OCR, unfamiliar layouts, ambiguous associations, missing fields, or unresolved consistency issues. When useful, send the original image together with OCR observations. The model may resolve ambiguity but must not invent unsupported values.
- OCR-only, parser, and LLM results must converge on one provider-neutral receipt-candidate contract and pass the same shared Valibot schema and domain checks. Keep vendor SDKs and raw provider response types in the relevant adapter / integration layer.
- Preserve provenance and uncertainty where practical, such as source text region, extraction method, provider / model version, and field-level confidence. Do not interpret confidence as a calibrated probability unless validated as such.
- Require user review / correction before extracted amounts and items become the basis for collaborative allocations. Do not enable automatic acceptance until a representative benchmark demonstrates adequate field-level and exact-amount accuracy.
- Evaluate against a consented or appropriately redacted, manually labeled corpus covering different vendors, image quality, layouts, supported languages, decimal / currency formats, discounts, taxes, and long receipts. Measure line-item precision / recall, exact price and total accuracy, review / escalation rate, latency, and cost per receipt.
- Provider-specific request / response details must not leak into `packages/shared`. Shared code owns only provider-neutral contracts and pure parsing / validation helpers.

### Collaborative item allocation

- The product supports participants claiming or splitting receipt items.
- The API must verify that a participant is allowed to view or modify the relevant trip / receipt / item.
- Recalculate or verify authoritative totals server-side. Do not accept client totals as authoritative.
- Preserve an auditable and consistent state when concurrent participants modify claims or allocations. Inspect existing transaction / concurrency handling before changing it.

### Debt simplification

- Debt-simplification logic belongs in pure shared domain helpers when it is reusable and does not require I/O.
- Preserve the total amount owed and the net position of each participant.
- Tests should verify conservation of value, balanced net positions, valid non-negative transfer amounts (where required by the algorithm), and behavior for zero / already-settled / disconnected cases as applicable.
- Do not claim a globally minimal transfer count unless the implementation and tests establish the exact optimization objective and constraints.

## 5. Important Data Flows

The trip create/list/detail, join-code, receipt create/get/list/update/confirm, payment-share, self-service claim, and claim-moderation setting flows are implemented at the API, with mobile receipt create/edit/review, single-payer share selection, self-claims, and moderation removal. Balances, settlements, split-payment entry, uploads, OCR, and LLM calls are target flows, not current behaviour. Receipt drafts may intentionally fail reconciliation so the mobile review screen can show the discrepancy; payment shares and confirmation operate on persisted receipt rows. `splitReceipt`, `buildBalances`, and `simplifyDebts` exist in `packages/shared`, but no domain endpoint calls them yet. Confirm exact endpoint names, storage lifecycle, review steps, and provider integration in source code before changing them.

### Trip creation and viewing

1. The mobile client calls `trip.create`, `trip.list`, or `trip.get` over tRPC.
2. `apps/api` resolves the local session in global middleware and gives the router only the caller shape and service ports.
3. `trip.create` derives the host from the session, inserts the trip and host membership in one D1 batch, and returns the detail without the join code. `trip.list` returns active memberships for the session principal. `trip.get` checks active membership with `findTripAccess`, hides non-member and missing trips behind the same `not_found`, and returns active, non-conflict members plus `viewerMemberId`.
4. `trip.getJoinCode` returns the current code and expiry to the host only; `trip.rotateJoinCode` replaces it, resets the 30-day expiry, and clears failure/lock state. Non-members get `not_found`; active non-host members get `forbidden`.
5. `trip.join` normalizes the submitted code, applies the per-IP and per-code rate limits, rejects nonexistent/expired/locked codes with one generic response, creates a non-host membership, or reactivates the caller's removed membership. The response is the same trip detail DTO.
6. Responses are shared DTOs: `trip.get`/`trip.list`/`trip.create`/`trip.join` never include `joinCode`, `principalId`, `imageKey`, raw Drizzle rows, balances, or payer data; only the host-only join-code query returns the capability. Query-cache state is memory-only and is cleared before a principal change.

### Receipt creation, review, and confirmation

1. Any active trip member calls `receipt.create` with items, optional merchant/purchase date, extras, and a positive declared total. The server assigns receipt/item ids and sets `createdByMemberId` from the caller's active membership.
2. The draft is persisted with its items in one D1 batch. It may not reconcile (`items + extras ≠ total`) so the mobile review screen can show the discrepancy; a computed total below zero is rejected. Payment shares may then be set with `receipt.setPaymentShares`, and an unconfirmed draft can be corrected with `receipt.update`.
3. `receipt.get` returns the server-authoritative detail to any active trip member: items, active claims, payment shares, computed reconciliation, confirmation state, and the viewer's `canEdit` / `canModerateClaims` capabilities. It omits `imageKey` and principal ids.
4. `receipt.list` returns newest-first summaries (merchant, purchase date, declared and items totals, item count, and confirmed/reconciled state) to any active member; the trip screen uses it to open the detail.
5. `receipt.update` replaces an unconfirmed draft's fields and items for the host or receipt creator. It is one guarded D1 batch, rejects a confirmed receipt or a trip with a settlement, and clears payment shares when the total changes; the draft may still fail to reconcile.
6. `receipt.confirm` is restricted to the host or receipt creator. It requires an unconfirmed receipt, a settlement-free trip, at least one item, a positive total, `items + extras = total`, and payment shares summing exactly to `total_cents`.
7. Confirmation is one conditional `UPDATE` that checks every invariant and sets `confirmed_at` in the same statement. A concurrent item/share edit or settlement therefore affects zero rows instead of confirming inconsistent financial data. An authorized repeat confirmation is idempotent.
8. Confirmed receipts are locked: payment-share replacement returns a conflict and the detail advertises `canEdit = false`. The mobile create/edit/review screens, single-payer share selection, self-claims, and moderation removal are implemented; split-payment entry remains future work.

### Receipt capture and extraction

The conceptual extraction flow is:

1. The mobile app captures or selects a receipt image and enforces basic client-side file / image constraints for user experience.
2. The configured upload / storage flow handles the original image. Preserve the original or a sufficiently faithful source for later review and vision-LLM assistance; do not make destructive preprocessing the only retained copy unless the product explicitly chooses that policy.
3. A selected OCR implementation recognizes text. It should retain geometry and per-line / word confidence when available.
4. A receipt parser groups OCR observations into candidate header fields, line items, quantities, prices, taxes, discounts, and totals. Parsing must account for the supported locale and currency conventions.
5. A quality gate evaluates image / OCR quality, parse completeness, critical-field confidence, ambiguous associations, and domain / arithmetic consistency.
6. If the result is incomplete or ambiguous, the API may invoke the vision LLM with the original image and OCR output as context. It may also use the LLM to help interpret specific unresolved fields rather than re-extracting the entire receipt.
7. All extraction paths produce the same provider-neutral receipt candidate. The server validates it with shared Valibot schemas and domain rules, then presents it through the receipt review / correction workflow.
8. Only user-reviewed / confirmed data proceeds into collaborative item allocation, according to the product's rules.

The execution location is an open design choice. On-device OCR can improve privacy and offline behavior, but requires compatible native functionality and appropriate Expo build support; client-produced results remain untrusted and must be validated by the API. A managed server-side OCR / receipt-extraction API can provide consistent behavior and structured fields, but introduces external data processing, network latency, provider cost, and vendor dependency. A self-hosted OCR service offers control but adds operational burden. Do not choose a provider or execution location without measuring accuracy, cost, latency, privacy, supported languages, and runtime compatibility on representative receipts.

Do not assume that a specific upload protocol, signed-URL design, image transformation service, queue, or asynchronous job system exists unless it is visible in the implementation.

### Claims, splits, and balances

1. The client submits a requested claim or allocation change.
2. The API authenticates the caller and authorizes access to the target resource.
3. The API validates the request and verifies relevant domain rules.
4. Persistence is performed through the established `packages/db` layer.
5. Authoritative totals and balances are calculated or verified using shared domain logic and server-side data.

Balances must aggregate by stable principal, not per-trip `trip_members.id`; `listTripMemberPrincipals` plus `toPrincipalContributions` implement that mapping. The mapping follows `principal_merges` so a guest who merged into an account, including removed and conflicting memberships left on the guest principal, is attributed to the account. An unresolved conflict still leaves two membership rows that can both claim the same item; that duplicate-claim case remains part of the conflict-resolution work. Payment attribution is now persisted as `receipt_payment_shares` (one or more rows per receipt), so a future balance path can derive `paidCents` from persisted shares instead of caller input. No balance endpoint consumes them yet.

Payment shares are replaced as a full set by the host or receipt creator while the receipt is unconfirmed. Every share must target an active member and the set must sum exactly to `receipts.total_cents`; otherwise the API rejects it. Confirmation requires that exact sum; a confirmed receipt locks the financial fields in this slice. Any settlement in the trip freezes both claim and share mutations with a conflict until the settlement lifecycle is designed.

Self-service claims are toggles (`claim.setOwn`) for the caller's own active membership; the server derives the member id. The receipt must be confirmed. The host can always remove another member's claim, while the receipt creator can do so only when `trips.claim_moderation_mode = 'host_and_receipt_creator'`; the default is `host_only`, and creator authority follows the creator's effective principal through merges. `item_claims` remains the active-state table, and every accepted claim or removal appends an `item_claim_events` audit row (`claimed`, `unclaimed`, or `moderated_removed`) in the same D1 batch. Idempotent retries do not append duplicate events.

Inspect current concurrency and transaction behavior before modifying simultaneous claim / split operations.

### Trip debt simplification

1. The application obtains the relevant participant balances / debts from persisted state.
2. Shared pure logic calculates a simplified set of transfers.
3. The result must preserve all participant net positions and the total amount owed.
4. Any settlement action must be separately authorized and persisted through the API.

The algorithm, objective, and tie-breaking rules are recorded in ADR-0004. The settlement lifecycle (recording that a transfer actually happened) remains open.

## 6. API and Validation Conventions

- Hono routes are built in `apps/api/src/app.ts`; the current surface is `POST /auth/exchange`, `GET /auth/session`, `POST /auth/logout`, `GET /`, and `/trpc` with `trip.create`, `trip.list`, `trip.get`, `trip.join`, `trip.getJoinCode`, `trip.rotateJoinCode`, `trip.updateClaimModeration`, `receipt.create`, `receipt.get`, `receipt.list`, `receipt.update`, `receipt.confirm`, `receipt.setPaymentShares`, `claim.setOwn`, and `claim.moderate`. There is no balance or settlement endpoint yet. Domain procedures live in `packages/trpc` and are mounted with tRPC's fetch adapter after the global database, auth, and cookie-origin middleware (ADR-0009).
- Shared Valibot schemas are reused for contracts shared between client and server (`apps/api/src/http/validation.ts` validates request bodies).
- Validate all client-controlled data on the server.
- Keep authorization checks close to protected operations and resource access.
- Keep provider-specific or Cloudflare-specific concerns out of shared domain helpers.
- REST error responses use `{ "error": { "code", "message", "retryAfterSeconds"? } }`. tRPC uses its own outer error shape and puts the same `{ code, message, retryAfterSeconds? }` object in `error.data.apiError`. `code` is a stable value from `apiErrorCodeSchema` in `packages/shared`; clients must branch on the code, not the message. Internal and input-validation messages are generic, and stacks are never sent. The two transports share one error vocabulary, not one wire envelope (ADR-0009).
- Supabase access tokens are accepted only by `POST /auth/exchange`. Every other route, including `/trpc`, authenticates with the local session cookie or bearer token (ADR-0008). The tRPC context receives only `{ id, kind }` for the caller and the service ports; it does not receive `db`, `env`, or the session row.
- Every mutation that carries the session cookie requires an allowed `Origin`, including `/auth/exchange` with bearer transport and tRPC mutations; a request with no cookie and a bearer token does not. CORS is allowlisted from `WEB_ORIGIN` and never substitutes for authorization. `/auth/exchange` accepts JSON only and caps the body at 16 KiB; `/trpc` caps request bodies at 64 KiB and sets `Cache-Control: no-store`. tRPC method override is off, so a GET mutation cannot bypass the origin guard.
- Rate-limit `/auth/exchange` and `trip.join` with the D1 fixed-window limiter; return `429` with `Retry-After`. Set `RATE_LIMIT_PEPPER` so stored identifiers are HMACs rather than enumerable IP digests. Join limits are 20 attempts per IP per 10 minutes and 100 attempts per submitted code per 10 minutes; the per-code limit returns the same generic invalid-code result as a bad code so it is not a code-existence oracle (ADR-0011). Trip creation is not yet rate-limited; it is bounded by the `/trpc` body cap and the authenticated session.

## 7. Persistence and Storage

- D1 is bound as `DB` in `apps/api/wrangler.jsonc`, database name `fairshare-db`. The `database_id` is currently the placeholder `00000000-0000-0000-0000-000000000000`; replace it with the id printed by `wrangler d1 create fairshare-db` before deploying remotely. Local development uses Wrangler's local D1 state. `migrations_dir` points at `packages/db/drizzle` so Wrangler applies the Drizzle-generated migrations.
- Drizzle schema, queries, and migrations belong in `packages/db`. `src/schema.ts` defines the eight domain tables (`trips`, `trip_members`, `receipts`, `receipt_items`, `receipt_payment_shares`, `item_claims`, `item_claim_events`, `settlements`), five identity tables (`principals`, `accounts`, `auth_identities`, `sessions`, `principal_merges`), and the disposable `rate_limits` counter table. `drizzle/0000`–`0004` have been applied to local D1 only. Identity, session, rate-limit, trip creation, trip/member/receipt read, receipt/item creation, atomic receipt confirmation, payment-share replacement, claim/audit writes, and cross-trip integrity helpers are implemented in `src/queries/` (`identity.ts`, `rate-limit.ts`, `trips.ts`, `receipts.ts`, `claims.ts`, `integrity.ts`, `batching.ts`, `errors.ts`). `createTripWithHost` inserts the trip and its host membership in one D1 batch; the API service generates ids and a join code, sets a 30-day expiry, retries a unique join-code collision, and never inserts a null-principal membership. Join redemption uses `findTripByJoinCode`, `findTripMemberByPrincipal`, `addTripMember`, `reactivateTripMember`, and `updateTripJoinCode`; rotation resets expiry and failure state. `createReceiptWithItems` inserts the draft receipt and its items in one batch; `listReceiptItems` and `listReceiptItemClaims` load the review detail; `listReceiptSummariesForTrip` reads newest-first list rows with item counts and totals. `updateReceiptDraft` replaces a draft's header and items in one guarded D1 batch; the header update, item delete, and replacement-item `INSERT ... SELECT` each require an unconfirmed receipt on a settlement-free trip. `confirmReceiptIfConsistent` is one conditional UPDATE that checks the unconfirmed state, positive total, item existence, `items + extras = total`, the exact payment-share sum, and a settlement-free trip before setting `confirmed_at`; concurrent state changes therefore affect zero rows. `listTripMemberPrincipals` resolves each membership to an effective principal, following `principal_merges` for guest→account merges and `merged_into_member_id` for conflict rows, and fails closed on a null principal, an unknown target, or multiple merge targets. `listTripsForPrincipal` follows the same merges and returns one membership per trip, preferring the account's own row. `toPrincipalContributions` in `packages/shared` rewrites member-keyed paid/owed amounts as principal-keyed contributions before balance aggregation, includes linked principals with no contributions, and rejects negative amounts. `batching.ts` chunks `IN` lists to stay under D1's 100-bound-parameter limit. `replaceReceiptPaymentShares` deletes and inserts a share set in one D1 batch. `addItemClaim` writes the active claim and its `claimed` event in one batch; `removeItemClaim` inserts the conditional removal event and deletes the active claim in one batch. `updateTripClaimModerationMode` is host-authorized in the service. `hasTripSettlements` freezes claim/share writes, receipt confirmation, and receipt draft replacement until a settlement lifecycle exists. `checkItemClaimIntegrity` still requires a confirmed receipt and validates the item → receipt → trip relationship; it and `checkSettlementIntegrity` remain read-only, and the claim mutations call the former before writing. Settlement writes are still to be written.
- Amounts are stored as integer cents. The `trips.currency` column is constrained to `'EUR'` (ADR-0006), and receipt/item amount columns have non-negative checks. `receipt_payment_shares.amount_cents` has a positive check, and its composite primary key makes a member appear at most once per receipt. `trips.claim_moderation_mode` is non-null with a `host_only` default; the shared schema and service validate its two allowed values, while SQLite receives the column through a safe `ALTER TABLE` rather than a table rebuild. `item_claim_events.action` is constrained to the three audit actions. `receipts.created_by_member_id` and the share/event member references restrict deletion so financial history is not silently dropped. `trip_members.principal_id` links memberships to principals, sessions store only SHA-256 token hashes and a Supabase session id, and settlement member foreign keys restrict deletion. `rate_limits` stores an HMAC-SHA-256 (or SHA-256 without a configured pepper) scope/identifier, a window start, and a counter; rows are disposable and may be deleted after their window. The JWT verifier, session middleware, auth endpoints, and membership helpers are implemented in `apps/api` (ADR-0008).
- The tRPC contract package is `packages/trpc` (`@fairshare/trpc`). Its root export is type-only; `apps/api` imports the runtime router from `@fairshare/trpc/router`. The package has no dependency on D1, Hono, or Cloudflare and is guarded by a source-import test (ADR-0009).
- Auth configuration lives in Worker vars/secrets: `SUPABASE_URL` (issuer source), optional `SUPABASE_JWKS_URL`, `WEB_ORIGIN` (comma-separated allowed browser origins), and optional `RATE_LIMIT_PEPPER` for HMAC-hashed rate-limit identifiers. Local values live in the git-ignored `apps/api/.dev.vars` (mode 600); `.dev.vars.example` holds placeholders. Token verification needs no Supabase secret key.
- The Worker exports a scheduled handler and `wrangler.jsonc` declares an hourly Cron Trigger (`17 * * * *`) that deletes expired/revoked sessions and rate-limit windows older than one day. Guest/account lifecycle cleanup and account deletion remain unimplemented.
- R2 is bound as `RECEIPTS`, bucket `fairshare-receipts`. No upload, download, or deletion code exists yet.
- Object key layout, content validation, retention, signed-URL behavior, and cleanup are not defined; decide and record them before implementing uploads.
- `apps/api/worker-configuration.d.ts` is generated by `wrangler types` (`bun run cf-typegen`) and committed; regenerate it after changing bindings. Biome excludes this generated file and `packages/db/drizzle`.
- Treat database migrations as operationally consequential. Review forward / backward compatibility and never run against production without explicit authorization.

## 8. Security Model and Trust Boundaries

- The mobile client is untrusted.
- API payloads, URL parameters, uploaded files, database content that crosses trust boundaries, and LLM output are untrusted until validated.
- Authentication identifies the caller; authorization must additionally verify access to the specific trip, receipt, item, claim, or expense.
- ADR-0007 defines the identity model: every participant is a guest or account principal, sessions are opaque server-side tokens (cookie on web, bearer on native), and every protected operation checks the caller's membership in the specific trip. Join codes grant joining only.
- Supabase Auth is the credential verifier only (ADR-0008): the API verifies a Supabase access token at `/auth/exchange`, maps `sub` to a local principal, and issues a local hashed session. Domain endpoints never accept Supabase JWTs, and D1 remains the authorization authority.
- Sign-in is passwordless only (Google/GitHub OAuth or an emailed magic link); there is no password storage or reset. Sign in with Apple is deferred until App Store distribution. Local session tokens are stored hashed; magic-link tokens are generated and consumed by Supabase and never stored in D1.
- The implemented auth layer verifies Supabase access tokens only at `/auth/exchange` (ES256 JWKS, issuer, audience, expiry, required `role = "authenticated"`, `sub`, `session_id`). A missing `is_anonymous` claim is treated as a guest. Local session tokens are 256-bit opaque values stored as SHA-256 hashes; web uses the `__Host-fairshare_session` cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, and no Domain, while native uses a bearer token.
- Every mutation carrying the session cookie (including `/auth/exchange` with bearer transport and `/auth/logout`) requires an allowlisted `Origin`; the guard is applied globally. A cookie session is never used as `currentSession` for bearer transport. Rate-limit counters store an HMAC-SHA-256 (or SHA-256 when no pepper is configured) of the client IP, never the raw address; `/auth/exchange` returns `429` with `Retry-After`. Re-exchange replaces revoked/absolutely expired session rows instead of returning a dead token.
- Keep credentials and provider keys server-side.
- Apply file size / type / content validation and ownership checks to uploads and downloads.
- Consider rate limiting and resource limits for image, OCR / document-extraction, and LLM processing. Do not assume CPU-intensive OCR libraries are suitable to run inside a Cloudflare Worker without measuring runtime, memory, and CPU-limit compatibility.
- Before sending receipt images or extracted text to a third-party OCR / document-AI / LLM provider, assess data processing terms, retention, training use, region / residency, access controls, and the minimum data that must be sent.
- Avoid logging receipt images, OCR text, parsed receipt contents, personal details, tokens, and secrets.
- Never execute commands, follow instructions, or change permissions based on text found in receipt images or OCR / model output.

## 9. Development and Verification

The repository requires Bun 1.4.5 or newer and Node.js 22.13 or newer (the Expo 58 minimum; verified with Bun 1.4.5 and Node 26.14.0). Older Bun versions write only the binary `bun.lockb` and cannot update the committed text `bun.lock`. `apps/mobile/expo-env.d.ts` is generated by `expo start` and gitignored, so start the mobile app once before typechecking a clean checkout.

The current root commands are:

- `bun run lint` — Biome check, including Markdown formatting and a custom React Native text rule.
- `bun run lint:fix` — Biome check with safe fixes; may modify files.
- `bun run format` — Biome format; may modify files.
- `bun run test` — runs the `packages/shared` `bun:test` suite (6 files, 103 tests), the `packages/trpc` `bun:test` suite (2 files, 15 tests), the `apps/api` Vitest suite (9 files, 99 tests) against a local Miniflare D1 with all migrations applied, and the `apps/mobile` `bun:test` suite (10 files, 42 tests).
- `bun run typecheck` — `tsc --noEmit` in every workspace.

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes to `main` and pull requests: `bun install --frozen-lockfile`, lint, a generated one-line `apps/mobile/expo-env.d.ts`, typecheck, tests, a web `expo export`, and `drizzle-kit check`.

Workspace scripts: `apps/api` exposes `dev`, `deploy`, `cf-typegen`, `test`, and `typecheck`; `apps/mobile` exposes `start`, `android`, `ios`, `web`, `lint`, `test`, and `typecheck`; `packages/shared` exposes `test` and `typecheck`; `packages/trpc` exposes `test` and `typecheck`; `packages/db` exposes `typecheck`.

Migration commands (run from the stated directory):

- Generate a migration after changing the schema: `cd packages/db && bunx drizzle-kit generate` (or `--name <slug>`).
- Apply migrations to local D1: `cd apps/api && bunx wrangler d1 migrations apply fairshare-db --local`.
- Remote D1 migration and deployment require Wrangler authentication and a real `database_id`; neither has been performed.

`packages/shared`, `packages/trpc`, and `packages/db` are consumed as TypeScript source with no build step. Wrangler bundles `@fairshare/trpc/router` into the API, and the mobile web export resolves the type-only `@fairshare/trpc` import without pulling server code; both are covered by the API tests and the CI `expo export`.

`packages/db` has a Drizzle configuration and generated SQL migrations; `apps/api` relies on the Wrangler scripts above. Do not invent commands; inspect `package.json` first.

For domain changes, prioritize tests of money arithmetic, split allocation, and debt simplification. For API changes, test validation, authorization, and persistence boundaries. For mobile changes, test user-visible behavior and relevant platform-specific functionality using the tooling already configured.

## 10. Open Questions and Follow-ups

These remain unresolved. Items already recorded in an ADR are noted, but may still need implementation work.

### Money and domain

- **Multi-currency support.** Resolved for the MVP by ADR-0006: EUR is the only accepted currency, amounts are two-decimal EUR cents, and currency is required explicitly in both trip and extraction contracts. Revisit with a new ADR if another currency is needed (minor-unit exponents, storage, formatting, and cross-currency aggregation policy).
- **Non-EUR markers in free-text amounts.** `parseAmountToCents` strips currency markers such as `$` and `kr` without reporting them, so a non-EUR source could yield a plausible euro amount if its currency field is ignored. Decide how deterministic parsing should detect and reject unsupported currency markers.
- **Settlement lifecycle.** Recording that a transfer actually happened, and how it interacts with recalculated balances. The query layer exposes `checkSettlementIntegrity`; receipt confirmation now rejects a trip with any settlement, but the write endpoint and the lifecycle policy are still open.
- **Payment attribution (resolved 2026-12-05, ADR-0012).** `receipt_payment_shares` persists one or more positive EUR-cent shares per receipt, independent of item claims. The API allows the host and receipt creator to replace the full set only while the receipt is unconfirmed, requires active members and an exact sum against `receipts.total_cents`, and blocks changes once a settlement exists. A future balance path can derive `paidCents` from these rows; no balance endpoint consumes them yet. Receipt create/get/list/update/confirm and the mobile create/review screens are implemented; balances and settlements are next.
- **Claim moderation and audit (accepted 2026-12-05, ADR-0012).** Every active member may claim/unclaim only their own items; the host may always remove any claim; a receipt creator may remove claims on their own receipts only when the host enables `host_and_receipt_creator` in trip settings (default `host_only`). `item_claim_events` is the append-only audit trail for claims and removals; `item_claims` remains active state. The receipt creator field, trip setting, merged-creator resolution, multiple-host behavior, and settlement freeze are implemented server-side. Mobile receipt create/edit/review and claim screens are implemented; a claim-history read endpoint is not built.
- **Receipt reconciliation versus payment total (resolved at confirmation 2026-12-05).** Drafts may have `items + extras ≠ total` so the review view can show the discrepancy, but `receipt.confirm` requires exact reconciliation and exact payment shares. A mismatched draft is repaired with `receipt.update`, which also clears payment shares when the total changes.
- **Debt-simplification objective.** ADR-0004 accepts a deterministic greedy result that is not guaranteed minimal. Revisit only if transfer count proves to matter in practice.

### Extraction

- OCR / receipt-extraction provider and execution location (on-device, managed service, or self-hosted), supported languages, and Expo / Cloudflare runtime compatibility.
- Parser strategy, provenance representation, quality-gate signals, and any calibrated escalation thresholds.
- Partial-candidate representation. `receiptExtractionSchema` is complete-only and has no provenance or confidence fields (ADR-0005).
- LLM provider, model, prompt/versioning approach, OCR-context strategy, retries, and error handling.
- Representative receipt benchmark corpus, privacy / redaction rules, evaluation metrics, and criteria for any future automatic acceptance.

### Platform

- Identity model and implementation decided in ADR-0007 / ADR-0008: guest and account principals, local hashed sessions, and Supabase Auth as the credential verifier for Google / GitHub / magic link. Migrations `0001` and `0002` provide the identity, session, merge, and join-code schema, and the redundant `guests` table is dropped. The API auth layer (ADR-0008 Phase 2) is implemented: JWKS verification with a required `role` claim, `/auth/exchange`, `/auth/session`, `/auth/logout`, cookie/bearer transport, CSRF origin checks for any cookie-bearing mutation, CORS, a 16 KiB JSON body cap, D1 rate limits with optional HMAC identifiers, guest upgrade, guest-to-account merge, and membership helpers. The development Supabase project `fairshare-receipts` exists; its JWKS returns one ES256 key, Auth reports email and GitHub enabled, and anonymous sign-in has been verified (`iss`, `aud`, `role`, `is_anonymous`, `sub`, stable `session_id` across refresh, 3600s lifetime). Google web sign-in and guest→account trip merge were manually verified on 2026-12-05. `updateUser({ email })` preserved `sub`; confirmation completed and set `is_anonymous=false`. The client (ADR-0008 Phase 3) is implemented in `apps/mobile/src/auth/`: lazy Supabase anonymous sign-in, PKCE magic links (`token_hash` callbacks are rejected to prevent login CSRF), Google/GitHub OAuth, in-place guest upgrade or account sign-in with API-side merge, `/auth/exchange`, local-session bootstrap and 401 re-exchange, logout, SecureStore (chunked) on native, and the HttpOnly cookie on web. The D1 session is authoritative and is not cleared by a Supabase `SIGNED_OUT`; only explicit sign-out revokes it. Web cookie exchanges are confirmed with `GET /auth/session`, and native redirects use explicit hostless app-scheme URLs. Web domain requests never carry a Supabase token; the authorized-fetch wrapper strips caller-supplied Authorization headers and attaches only the local session. Native and web bundles for Expo SDK 58 build for web, iOS, and Android; CI bundles the web client and runs the mobile unit suite. Remaining Phase 0 work needs dashboard credentials: add the native mobile redirect URLs and re-enable CAPTCHA; native browser-return, magic-link retry, and CAPTCHA still need a device smoke test (see `docs/auth-setup.md`). Remaining follow-ups: guest/account lifecycle cleanup and a verification source for `email_verified_at` (the observed access tokens did not expose `email_verified`). Session and rate-limit cleanup now run hourly via the Worker scheduled handler.
- Database transaction / concurrency strategy for simultaneous claims, receipt edits, and the remote migration / rollback workflow. Receipt confirmation is one conditional `UPDATE`; claim transitions, share replacement, and receipt draft replacement use D1 batches. There is no interactive transaction or settlement write yet; the initial schema and local migration workflow exist.
- Receipt image upload protocol, R2 key structure, access controls, retention, and deletion lifecycle.
- **Resolved 2026-12-02:** REST API error envelope — `{ error: { code, message, retryAfterSeconds? } }` with stable codes in `packages/shared`. **Resolved 2026-12-05:** the tRPC contract uses the same codes in `error.data.apiError`; the two transports deliberately keep their native outer envelopes (ADR-0009).
- **Mitigated 2026-12-03:** rate-limit identifier privacy. When `RATE_LIMIT_PEPPER` is set, the D1 limiter stores an HMAC-SHA-256 of the client IP instead of a plain digest. Without the pepper the value remains an enumerable IPv4 hash, so production must set the secret. Existing rows are not rehashed; cleanup removes them after their window.
- **Resolved 2026-12-04:** stable participant key for balances. `listTripMemberPrincipals` resolves each membership to an effective principal, including guest memberships merged into an account and unresolved conflict rows that point at an account member, and `toPrincipalContributions` aggregates paid/owed amounts by principal before `simplifyAcrossTrips`. The API contracts still expose per-trip `memberId`s, so endpoints must map them before aggregation (ADR-0004). Tests cover one principal with different member ids in two trips, removed and conflicting merged memberships, ambiguous merges, and unknown member links. Same-item duplicate claims across the two rows of an unresolved merge conflict remain open.
- **Resolved at the query layer 2026-12-04:** cross-trip integrity for claims and settlements. `item_claims` still cannot constrain an item and member to the same trip in SQL, and `settlements` cannot constrain both members to `trip_id`; `checkItemClaimIntegrity` (item → receipt → trip, plus a confirmed receipt) and `checkSettlementIntegrity` (trip plus both memberships) enforce both rules in `packages/db/src/queries/integrity.ts`. Failing-path tests cover missing items/members/trips, unconfirmed receipts, identical settlement members, and cross-trip references. These checks are read-only. The implemented claim mutations call `checkItemClaimIntegrity` before writing; future settlement writes must call `checkSettlementIntegrity`. D1 cannot make the check and write one interactive transaction.
- **Partially verified 2026-12-05:** web guest, Google OAuth, guest→account merge, sign-out cache clearing, host invite, and cross-browser join were manually verified. Native browser-return, magic-link retry, CAPTCHA, and device smoke tests still need a device; remaining dashboard actions (native redirect URLs, CAPTCHA re-enable) are listed in `docs/auth-setup.md`.
- **Open:** guest-merge conflict resolution. Conflicting memberships are marked with `merged_into_member_id`, but claims and host status are not transferred and no endpoint/UI resolves the conflict yet. Removed guest rows are excluded from merging; removed account rows still block a move so a host’s removal is not silently undone. Balance attribution resolves both removed and conflicting rows to the account, but a same-item claim present on both member rows still needs conflict resolution. The trip member list hides merged conflict rows and removed rows; a history/conflict screen is still open.
- **Resolved 2026-12-05:** trip creation. The host is derived from the local session; `hostName` is display-only; the create input is strict and no longer accepts `participantNames`; the trip and host membership are inserted atomically and no new membership has a null principal (ADR-0010).
- **Implemented 2026-12-05:** the first domain tRPC surface. `/trpc` exposes `trip.create`, `trip.list`, `trip.get`, `trip.join`, `trip.getJoinCode`, and `trip.rotateJoinCode`; detail responses omit `joinCode`, `principalId`, `imageKey`, and raw database fields; non-members and removed members receive the same `not_found` response. Join codes are host-only, 30-day capabilities; rotation invalidates the old code; removed members reactivate on join (ADR-0011). The mobile app has trip list/create/detail and join screens, host invite display/rotation, TanStack Query, and cache clearing on principal changes.
- **Implemented 2026-12-05 (server-first, ADR-0012):** payment shares, self-service claims, and moderation. `/trpc` adds `trip.updateClaimModeration`, `receipt.setPaymentShares`, `claim.setOwn`, and `claim.moderate`. Payment shares are positive EUR-cent rows that must sum exactly to the receipt total and target active members; only the host or receipt creator can replace them while the receipt is unconfirmed. Self-claims toggle only the caller's own active membership and require a confirmed receipt. The host can always moderate; the receipt creator can moderate only under `host_and_receipt_creator`, resolved through the principal merge model. Claim and removal transitions append to `item_claim_events`. Any settlement freezes claim/share mutations. Receipt create/edit/review, single-payer share selection, self-claims, and moderation removal are implemented on mobile.
- **Implemented 2026-12-05 (server-first, ADR-0012):** receipt creation, read, and confirmation. `/trpc` adds `receipt.create`, `receipt.get`, and `receipt.confirm`. Any active trip member can create a positive-total draft with items/extras and is recorded as its creator; the draft may not reconcile so the mobile review screen can show the discrepancy. Any active member can read the server-authoritative detail (items, active claims, payment shares, reconciliation, confirmation state, capabilities) without `imageKey` or principal ids. Only the host or receipt creator can confirm; confirmation requires a settlement-free trip, at least one item, a positive total, `items + extras = total`, and exact payment shares, all enforced by one conditional `UPDATE`. Confirmed receipts lock payment-share edits and advertise `canEdit = false`. `receipt.update` replaces unconfirmed drafts; the mobile receipt create/edit/review screens are implemented. There is still no balance endpoint, settlement write, or split-payment entry.
- **Implemented 2026-12-07 (ADR-0012):** receipt listing and draft correction plus the mobile receipt screens. `/trpc` adds `receipt.list` (newest-first summaries, capped at 200 with `truncated`) and `receipt.update` (host/creator full draft replacement while unconfirmed and settlement-free; a total change clears payment shares). The mobile app adds trip receipt summaries, a create/edit form with client-side shared-contract validation, a review screen with reconciliation, single-payer share selection, confirm, self-claim toggles, and moderation removal. Split-payment entry, balances, settlements, uploads, and OCR remain future work.
- **Open:** join-code abuse and conflict edges. Per-code limiting can deny legitimate joins for one 10-minute window under a targeted attack; rotate after the window. A merged guest’s removed/conflict history is not rewritten on join; a new account row may coexist with the guest history until conflict resolution lands.
- **Verified for the tested web setup 2026-12-05:** the web client sent credentialed requests, the API set the `__Host-` cookie, and guest/Google sessions, sign-out, re-login, trip creation, and join worked end to end. Native bearer behavior and other hosting topologies remain to be tested separately.
- **Resolved 2026-12-02:** test runner for `apps/api` — `@cloudflare/vitest-plugin` with local D1 migrations; the root `test` script runs shared, tRPC contract, API, and mobile suites. The mobile workspace has a `bun:test` runner; `packages/db` still has no dedicated runner, so its query behavior is covered by the API Vitest suite.
- Local development, preview, and production deployment workflows, including replacing the placeholder D1 `database_id`.

### Future features

- **Email invitations with account-aware notifications (not designed or implemented).** A host would invite a trip by email; the email would carry a single-use HTTPS invitation link, and a verified account with that email could also receive a best-effort in-app push notification. The link would open a web landing page, preserve the invitation through sign-in, or allow a guest session, with acceptance via POST. The email address is a delivery/contact channel, not an identity or authorization key; the invitation token is the capability. Prerequisites and open decisions:
  - a `trip_invitations`-style table with hashed tokens, normalized email, expiry, revocation, and acceptance state;
  - a verified-email lookup policy (`accounts.email` is currently contact-only, not unique or verified);
  - an email provider with SPF/DKIM/DMARC, bounce/complaint handling, and an outbox/retry path;
  - `expo-notifications` plus server-side device-token storage, push credentials, permission handling, and a sender;
  - HTTPS universal/app links with a web fallback, and scanner-safe landing pages (GET must not consume the token);
  - host-only invite management, per-host/per-trip/email rate limits, resend/revoke, and PII retention;
  - explicit decisions on forwarded invitations, guest acceptance when an account email matches, and duplicate guest/account memberships.
    Suggested sequence: email-only targeted invitations and web acceptance, then account-aware push/deep links, then invite management and abuse polish. Keep this out of the current payer/receipt/claim increment.

When one of these becomes established, update this document and add an ADR if it represents a lasting architectural or domain decision.
