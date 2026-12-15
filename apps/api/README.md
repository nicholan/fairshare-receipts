# API

Hono API on Cloudflare Workers for FairShare Receipts. The Worker exposes the auth layer, a placeholder root route, the private receipt-scan upload route, and the tRPC `/trpc` mount with the trip, receipt, payment-share, claim, balance, settlement, scan-processing, and scan-parsing procedures. See [`docs/architecture.md`](../../docs/architecture.md), [ADR-0008](../../docs/decisions/0008-supabase-auth-local-sessions.md), [ADR-0009](../../docs/decisions/0009-trpc-contract-package.md), [ADR-0012](../../docs/decisions/0012-payer-shares-and-claim-moderation.md), [ADR-0016](../../docs/decisions/0016-settlement-ledger-and-voids.md), [ADR-0017](../../docs/decisions/0017-server-side-google-vision-ocr-upload.md), and [ADR-0018](../../docs/decisions/0018-receipt-review-draft-and-scan-attachment.md) for the design.

## Routes

| Method | Path                                  | Auth                                    | Purpose                                                      |
| ------ | ------------------------------------- | --------------------------------------- | ------------------------------------------------------------ |
| `POST` | `/auth/exchange`                      | Supabase access token in the JSON body  | Exchange a Supabase token once for a local session           |
| `GET`  | `/auth/session`                       | Local cookie or bearer token            | Return the resolved principal and session expiry             |
| `POST` | `/auth/logout`                        | Local cookie or bearer token            | Revoke the local session and clear the web cookie            |
| `GET`  | `/`                                   | None                                    | Placeholder root response                                    |
| `POST` | `/trpc/trip.create`                   | Local cookie or bearer token            | Create a trip and its host membership                        |
| `GET`  | `/trpc/trip.list`                     | Local cookie or bearer token            | List the caller's active trips                               |
| `GET`  | `/trpc/trip.get`                      | Local cookie or bearer token            | Read one trip and its active members                         |
| `POST` | `/trpc/trip.join`                     | Local cookie or bearer token            | Redeem a join code and create/reactivate a member            |
| `GET`  | `/trpc/trip.getJoinCode`              | Local cookie or bearer token (host)     | Read the current host-only join code and expiry              |
| `POST` | `/trpc/trip.rotateJoinCode`           | Local cookie or bearer token (host)     | Replace the join code and reset its 30-day expiry            |
| `POST` | `/trpc/trip.updateClaimModeration`    | Local cookie or bearer token (host)     | Set the trip claim moderation policy                         |
| `POST` | `/trpc/trip.renameMember`             | Local cookie or bearer token            | Rename a member (host, or the member themself)               |
| `POST` | `/trpc/trip.addMember`                | Local cookie or bearer token (host)     | Add a placeholder member                                     |
| `POST` | `/trpc/trip.createMemberInvite`       | Local cookie or bearer token (host)     | Create a single-use token for a placeholder                  |
| `GET`  | `/trpc/trip.listMemberLinkRequests`   | Local cookie or bearer token (host)     | List pending placeholder-link requests                       |
| `POST` | `/trpc/trip.resolveMemberLinkRequest` | Local cookie or bearer token (host)     | Approve or deny a placeholder-link request                   |
| `POST` | `/trpc/trip.linkMember`               | Local cookie or bearer token (host)     | Recover-link an orphaned guest member                        |
| `POST` | `/trpc/claim.assign`                  | Local cookie or bearer token            | Assign a confirmed receipt item to a member                  |
| `POST` | `/trpc/receipt.create`                | Local cookie or bearer token            | Create a draft receipt; optional `scanId` attaches the image |
| `GET`  | `/trpc/receipt.get`                   | Local cookie or bearer token            | Read a receipt, items, claims, shares, and totals            |
| `GET`  | `/trpc/receipt.list`                  | Local cookie or bearer token            | List newest-first receipt summaries for a trip               |
| `POST` | `/trpc/receipt.update`                | Local cookie or bearer token            | Replace an unconfirmed draft (host/creator)                  |
| `POST` | `/trpc/receipt.confirm`               | Local cookie or bearer token            | Confirm a reconciled receipt (host/creator)                  |
| `POST` | `/trpc/receipt.setPaymentShares`      | Local cookie or bearer token            | Replace a receipt's payment-share set (host/creator)         |
| `GET`  | `/trpc/balance.getTrip`               | Local cookie or bearer token            | Applied balances, outstanding transfers, and history         |
| `POST` | `/trpc/settlement.record`             | Local cookie or bearer token            | Record a payment (host or payer)                             |
| `POST` | `/trpc/settlement.void`               | Local cookie or bearer token (host)     | Soft-void a settlement (host only)                           |
| `POST` | `/trpc/claim.setOwn`                  | Local cookie or bearer token            | Claim or unclaim the caller's own item claim                 |
| `POST` | `/trpc/claim.moderate`                | Local cookie or bearer token            | Remove another member's claim (host/enabled creator)         |
| `POST` | `/trips/:tripId/receipt-scans`        | Local cookie or bearer token (member)   | Upload a private receipt image for OCR (raw body)            |
| `POST` | `/trpc/scan.process`                  | Local cookie or bearer token (uploader) | Run Google Vision on an uploaded scan, with caching          |
| `GET`  | `/trpc/scan.parse`                    | Local cookie or bearer token (uploader) | Parse stored OCR observations into a review draft            |

`/auth/exchange` requires explicit `transport: "cookie" | "bearer"`, `Content-Type: application/json`, and a body of at most 16 KiB. Cookie transport sets the `__Host-fairshare_session` cookie and omits the raw token from the response; bearer transport returns `token`. Any request carrying the session cookie — including bearer transport and tRPC mutations — must include an allowlisted `Origin`; a cookie session is not used as the exchange’s current session in bearer mode. Logout revokes both a bearer credential and a separately presented cookie session. REST errors use `{ "error": { "code", "message", "retryAfterSeconds"? } }`, including `payload_too_large` (413) and `unsupported_media_type` (415). tRPC keeps its native envelope and puts the same stable `{ code, message, retryAfterSeconds? }` in `error.data.apiError`.

Receipt scan upload is the one binary REST exception: send `image/jpeg`, `image/png`, or `image/webp` as the raw request body with a matching `Content-Type`. The route requires active trip membership, enforces an 8 MiB body limit, validates the file header against the declared type and a 6,000-pixel longest-edge limit, and returns `{ scanId }`. The uploader then calls `scan.process`; only that member's effective principal may process it. `scan.process` caches a successful result and returns normalized OCR observations, or a failed result with a sanitized error code. No public image URL exists.

`scan.parse` is a read-only uploader-only query over a succeeded scan's stored observations. It returns a partial, non-authoritative review draft with stable issue codes and does not call Google Vision. Receipt creation accepts an optional `scanId`, verifies same-trip effective ownership, rejects processing/attached scans, and atomically sets `receipts.image_key` and `receipt_scans.receipt_id`; receipt DTOs never expose the key. Uploaded, failed, and succeeded scans can be attached, and a scan can be attached only once.

## Commands

Run from `apps/api` with Bun:

```bash
bun run dev         # local Worker on Wrangler (localhost)
bun run start:lan   # local Worker on 0.0.0.0:8787 for a phone on the LAN
bun run deploy      # deploy with --minify (requires Wrangler authentication)
bun run cf-typegen  # regenerate worker-configuration.d.ts
bun run test        # Vitest in the Workers runtime; local D1 with migrations
bun run typecheck   # tsc --noEmit
```

The Vitest suite (20 files, 186 cases) uses `@cloudflare/vitest-plugin` and applies `packages/db/drizzle` migrations to an isolated local D1 database. It covers identity queries, JWT verification (including required role claims), exchange/session/logout, guest upgrade and merge, rate limits and identifier hashing, cleanup, CORS/origin checks, membership authorization, trip create/list/get/join, host-membership creation, join-code retry/rotation/reactivation, join rate limits, host-only code access, host/self member rename, placeholder creation, invite-token join, generic-code link approval, guest recovery, claim assignment, only-self-or-host rename denial, receipt create/get/list/update/confirm with creator and capability fields, listing order and aggregates, draft replacement with payment-share reset, trip balances (confirmed-only, split claims, proportional extras, unclaimed bucket, multi-payer aggregation, and applied/voided settlement netting), settlement record authorization/active-member/cross-trip/self-settlement/amount-cap cases, settlement void host-only/idempotent/restore behavior, confirmation and draft/claim changes after a settlement (the ADR-0012 freeze is retired), the reconciliation and exact-sum confirmation gates, atomic confirmation against mismatched drafts, payment-share replacement and exact-sum/active-member/confirmed-receipt guards, self-service claim and unclaim with audit events, host and creator moderation, merge-resolved creator authority, sensitive-field exclusion, tRPC error/body limits, receipt image validation, scan upload authorization/ownership/rate limits, fake-provider OCR processing/caching/retry/failure cases, Google Vision response mapping, deterministic scan parsing/review-draft prefills, and guarded receipt-scan attachment/conflict cases. Parser unit tests live in `packages/shared`. No test calls live Google Vision. The pure tRPC router contract is tested separately in `packages/trpc`; there is no API test runner for mobile or the db package separately.

## Configuration

Local values live in `.dev.vars` (git-ignored, mode `600`). The committed `.dev.vars.example` contains placeholders:

- `SUPABASE_URL` — used to derive the issuer (`<url>/auth/v1`) and the default JWKS URL.
- `SUPABASE_JWKS_URL` — optional explicit JWKS override.
- `WEB_ORIGIN` — comma-separated allowed browser origins for CORS and cookie-origin checks.
- `RATE_LIMIT_PEPPER` — optional long random secret; when set, rate-limit identifiers are HMAC-SHA-256 rather than plain SHA-256. Set it in deployed environments.
- `SUPABASE_SERVICE_ROLE_KEY` — not used by the auth layer; reserved for a future server-side Supabase admin job. Keep it server-side only.
- `GOOGLE_VISION_API_KEY` — Google Cloud Vision API key for the OCR adapter (ADR-0017). Restrict it to the Cloud Vision API and keep it server-side. Without it, `scan.process` records a `configuration` failure; uploads still succeed.

No Supabase secret is required to verify access tokens. In deployed environments, provide these as Worker vars/secrets; the auth routes fail closed if the issuer cannot be resolved.

`wrangler.jsonc` provides two bindings and an hourly Cron Trigger:

- `DB` — D1 database `fairshare-db`. The `database_id` is a placeholder and all migrations have only been applied to local D1.
- `RECEIPTS` — R2 bucket `fairshare-receipts`. OCR uses it for the private original image, raw provider response, and normalized observations under `receipt-scans/<scanId>/`. There is no public read path, deletion, or retention cleanup yet.
- `triggers.crons` — `17 * * * *` runs `runCleanup`, deleting expired/revoked sessions and rate-limit windows older than one day. Local Wrangler does not schedule it.

The `AI` binding is commented out until a vision-LLM escalation adapter lands; the OCR adapter calls Google Vision over HTTPS and does not use Workers AI.

Apply migrations to local D1 from this directory:

```bash
bunx wrangler d1 migrations apply fairshare-db --local
```

`worker-configuration.d.ts` is generated by `bun run cf-typegen`, committed, and excluded from Biome; do not hand-edit it. The app is typed through `AppEnv` in `src/types.ts`, which extends `CloudflareBindings` with optional auth configuration:

```ts
// src/app.ts
const app = new Hono<AppEnv>();
```
