# FairShare Receipts

Collaborative receipt splitting for groups: photograph a receipt, extract the line items, let everyone claim what they had, and simplify the trip's debts into fewer transfers.

**Status:** ongoing hobby project · Phase 1 (money and splitting domain) complete · Phase 2 (database, API, identity) in progress · trip, join-code, receipt create/get/list/update/confirm, payment-share, self-service claim, claim-moderation, balance, settlement record/void, member-rename, member-management, guest device-link, private receipt-scan upload + Google Vision OCR, deterministic receipt review-draft + guarded scan-attachment backend slices, and mobile receipt capture/review-prefill flow implemented; mobile receipt, balance with payment recording, host member, quick-split history, and guest device-link screens built with global Quick receipt/Trips/Account tabs · last verified 2026-12-15

## Product goal

Splitting a shared bill is tedious and error-prone: someone has to read the receipt, work out who had what, distribute tax and tip, and then untangle who owes whom across several trips. FairShare Receipts is meant to handle that end to end:

1. A user photographs a receipt.
2. OCR recognizes the text, keeping line geometry and per-word confidence where the provider exposes it.
3. A deterministic parser turns OCR observations into candidate header fields and line items.
4. Quality and arithmetic checks decide whether the candidate is complete enough or needs vision-LLM assistance.
5. Participants review the receipt and collaboratively claim or split items.
6. The app calculates each participant's share and the trip balances.
7. Debts are simplified across trips to reduce the number of transfers.

Steps 1–4 and the collaborative UI describe the target design; the [status](#status) section states what actually exists today.

## Why this project exists

FairShare Receipts is a hobby project. I am building it to learn AI engineering and how to use AI tools in software development, not to launch a commercial product.

- **AI engineering in practice.** The interesting work is not calling a model. It is the staged OCR → parser → LLM pipeline, keeping every source on one validated contract, deciding when escalation is worth the cost, preserving provenance and uncertainty, and measuring field accuracy, exact-total accuracy, latency, and cost on a labeled receipt corpus.
- **AI-assisted development.** I want first-hand experience running a codebase with AI agents under real constraints: written invariants (`AGENTS.md`), architecture decision records, session handoffs, and a verification loop that has to pass before work counts as done.
- **Financial correctness.** Money is the part where "looks about right" is not good enough, so the domain logic is built around integer cents, deterministic rounding, conserved totals, and balanced net positions.

## Status

Verified on 2026-12-15 with Bun 1.4.5 and Node 26.14.0 by running `bun run lint`, `bun run typecheck` (5/5 workspaces), and `bun run test` (496 tests); CI runs the same checks plus a web bundle on pushes and pull requests. Manual web and Android smoke tests on 2026-12-08 verified guest trip creation, Google guest→account merge, guest device linking, placeholder recovery/merge, sign-out cache clearing, re-login, host invite display, cross-browser join by code, and the receipt create/edit/claim flows. The settlement ledger and payment UI have API/shared/mobile tests and a web export but no device smoke yet. The OCR upload, Google Vision adapter, deterministic parser, review drafts, and scan attachment have API/shared tests with fakes and fixtures; a live smoke with a synthetic receipt succeeded and exposed a real-response shape (word text supplied through symbols), which the adapter now handles. The mobile capture/review-prefill flow has helper tests and a web export; native camera/library device smoke is still pending.

| Area                                     | State                                 | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money, allocation, splitting, debt logic | Implemented                           | `packages/shared/src/{money,allocate,split,debts}.ts`, covered by tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Shared Valibot contracts                 | Implemented                           | Trip, quick-split history, member management/invite/join, receipt create/update/list/detail and reconciliation, payment-share, settlement record/void/history, trip-balance, member-rename, self-service claim, moderation, receipt-extraction, OCR observation/scan, receipt review-draft/scan-parse, auth-session, and API-error schemas                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Test suite                               | Implemented                           | 161 `bun:test` cases in `packages/shared`; 75 in `packages/trpc`; 186 Vitest cases in `apps/api` against local D1; 74 `bun:test` cases in `apps/mobile`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Database schema and migration            | Implemented (local)                   | Twenty Drizzle tables; `0000`–`0010` migrations applied to local D1 only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Domain query layer                       | Implemented                           | Quick-split snapshots and detail reads, placeholder member creation, invite hashing, link requests/linking, claim assignment, receipt/item creation, receipt list summaries, guarded draft replacement, atomic receipt confirmation, confirmed-receipt balance reads, trip/member/receipt reads, receipt-scan create/claim/complete/fail, guarded receipt-from-scan attachment, atomic trip + host creation, join-code lookup/reactivation/rotation, payment-share replacement, claim/audit writes, settlement ledger reads/writes with soft void, merge-aware principal mapping, applied settlement netting, chunking, and integrity checks                                                                                                                                                              |
| Cloudflare bindings                      | Configured                            | D1 `DB` used by the auth layer; R2 `RECEIPTS` stores private receipt-scan images and OCR artifacts under `receipt-scans/<scanId>/`; no download/deletion/retention cleanup yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| API                                      | Implemented (auth + domain)           | Hono auth endpoints including guest device tokens, private receipt-scan upload, plus `/trpc` with trip create/list/get/join (generic code, optional link request, or member invite token), host member add/invite/share/link-request/recovery controls on a dedicated Members page with Receipts/Balances/Members bottom tabs, host join-code get/rotate, host claim-moderation setting, host/self member rename, receipt create/get/list/update/confirm, receipt payment-share set, balance.getTrip, settlement.record/void, self-claim/assign/moderate, claim moderation, scan.process (Google Vision), scan.parse (deterministic review draft), receipt creation with optional scan attachment, and quickSplit.save/list/get                                                                           |
| Mobile app                               | Implemented (auth + trips + receipts) | Expo Router auth, trip list/create/detail, join-by-code, host invite/rotation, receipt capture via `expo-image-picker`/`expo-image-manipulator`, upload/OCR/parse prefill with review notes, receipt list/create/edit/review, split-payment shares, global Quick receipt/Trips/Account tabs, account-scoped quick-split history with item/claim detail, per-trip Receipts/Balances/Members tabs, member rename, host add/invite/recovery/share/approval, placeholder merge, guest device-link codes, two-card join (trip code or personal invite), self-claims, moderation removal, and balance-screen payment recording/voids; Supabase PKCE auth, SecureStore/HttpOnly sessions, tRPC + TanStack Query; web and Android smoke verified for auth, trips, and receipts (device smoke pending for capture) |
| OCR, parser, quality gate, LLM adapters  | Partially implemented                 | ADR-0017/0018/0019: private image upload, Google Vision `DOCUMENT_TEXT_DETECTION` adapter, provider-neutral OCR observations, scan persistence, deterministic receipt parser/review draft, guarded scan attachment, and mobile capture/prefill implemented; quality gate, labeled corpus/evaluation, and LLM escalation not started; complete-only extraction contract and reconciliation gate remain                                                                                                                                                                                                                                                                                                                                                                                                     |
| Identity and auth                        | Implemented (API+client)              | ADR-0007/0008; guest/account principals, hashed local sessions, exchange, guest upgrade/merge, hardened client flows; web and Android guest/Google/merge smoke verified; native browser-return and CAPTCHA pending                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Domain endpoints, deployment             | Partial                               | Auth and trip/receipt/claim/balance/settlement tRPC endpoints exist, including member-management procedures; deployment is pending; D1 id is a placeholder; Wrangler not authenticated                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Tech stack

| Layer          | Technology                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------- |
| Language       | TypeScript with strict settings across all workspaces                                          |
| Monorepo       | Bun 1.4.5 workspaces (five workspaces) with root lint, format, test, typecheck                 |
| Mobile         | Expo SDK 58, React Native 0.88, Expo Router                                                    |
| API            | Hono 4 on Cloudflare Workers, Wrangler 4; tRPC v11 fetch adapter                               |
| Database       | Cloudflare D1 with Drizzle ORM and drizzle-kit migrations                                      |
| Authentication | Supabase Auth (credential verification) + local D1 sessions (API and client implemented)       |
| Object storage | Cloudflare R2 (binding only)                                                                   |
| Validation     | Valibot contracts in `packages/shared`                                                         |
| Client state   | TanStack Query v5 with the tRPC v11 integration (`httpLink`)                                   |
| Quality        | Biome 2 (lint and format), `bun:test`, Vitest with `@cloudflare/vitest-plugin`, `tsc --noEmit` |
| Planned        | OCR, evaluation harness, account lifecycle cleanup, and deployment                             |

## Engineering decisions worth a look

- **Money never touches floating point.** `Cents` is a branded integer type with a single conversion gate (`toCents`), and `formatCents` is the only function that divides by 100 ([ADR-0001](docs/decisions/0001-integer-cents.md)).
- **Rounding is deterministic.** Indivisible amounts use largest-remainder allocation with BigInt arithmetic and index tie-breaking, so client and server produce identical splits ([ADR-0002](docs/decisions/0002-largest-remainder-allocation.md)).
- **Unclaimed money stays visible.** Items nobody claimed are tracked in their own bucket instead of being silently redistributed ([ADR-0003](docs/decisions/0003-receipt-split-semantics.md)).
- **Payment attribution is explicit, and claims are self-service.** A receipt has one or more positive EUR-cent payment shares that must sum exactly to its total; only the host or receipt creator can replace them while the receipt is unconfirmed. Members toggle only their own claims, the host can always moderate, and the creator can moderate only when the host enables it. Every accepted claim or removal appends an audit event ([ADR-0012](docs/decisions/0012-payer-shares-and-claim-moderation.md)). Settlements are an append-only, voidable ledger: the host or payer records a positive amount, host-only voids correct mistakes, and non-voided payments net into the outstanding balances; recorded payments never rewrite receipt or claim data ([ADR-0016](docs/decisions/0016-settlement-ledger-and-voids.md)).
- **Confirmation is a financial gate, not a UI convention.** A draft may show a discrepancy, but `receipt.confirm` requires a positive total, at least one item, `items + extras = total`, exact payment shares, and host/creator authority. All conditions are checked in one conditional database update, so a concurrent edit cannot confirm an inconsistent receipt; confirmed receipts lock edits ([ADR-0012](docs/decisions/0012-payer-shares-and-claim-moderation.md)).
- **Debt simplification is stated honestly.** Greedy max-creditor/max-debtor matching, bounded at n−1 transfers and explicitly not marketed as minimal, with tests for conservation of value and balanced net positions ([ADR-0004](docs/decisions/0004-debt-simplification.md)). Balances are keyed by principal: `toPrincipalContributions` maps per-trip member ids before cross-trip aggregation, including removed and conflicting guest memberships merged into an account. Persisted payment shares supply payer attribution, and `balance.getTrip` nets recorded settlements into the outstanding plan.
- **Extraction has one contract and no automatic trust.** OCR and LLM output are candidate data that must pass the same Valibot contract and an arithmetic reconciliation gate before a human reviews it ([ADR-0005](docs/decisions/0005-receipt-extraction-contract.md)).
- **Anonymous first, accounts optional.** Guests are first-class principals; creating an account upgrades the same principal in place, and sign-in is passwordless (email magic link, Google, or GitHub; Apple deferred until App Store distribution). Supabase Auth verifies credentials, but our D1 sessions and membership checks stay authoritative ([ADR-0007](docs/decisions/0007-anonymous-first-identity.md), [ADR-0008](docs/decisions/0008-supabase-auth-local-sessions.md)).
- **Sessions are ours.** A Supabase access token is exchanged once for a 256-bit local session whose SHA-256 hash is all D1 stores. Web uses a `__Host-` HttpOnly cookie; any mutation carrying that cookie requires an allowlisted Origin, including bearer-transport exchange. Native uses a bearer token. `/auth/exchange` is rate-limited in D1, and membership authorization is checked per trip, not inferred from authentication.
- **The transport has a pure contract.** tRPC procedures live in `packages/trpc`, which cannot import D1, Hono, Cloudflare globals, or app code. `apps/api` owns the runtime services and mounting; mobile imports only the router type and uses `httpLink`, keeping the existing cookie/bearer and single 401-refresh path ([ADR-0009](docs/decisions/0009-trpc-contract-package.md)).

## How AI is used — and kept honest

The extraction pipeline is designed, not built yet. The design constraints:

- OCR first, deterministic parsing second, and the vision LLM only as an escalation for receipts that stay ambiguous or incomplete.
- Every path converges on one provider-neutral candidate contract; vendor SDKs and raw response types stay in the API integration layer.
- The model may resolve ambiguity but must not invent missing items, prices, totals, or currency. Uncertainty is preserved and shown for correction.
- Nothing extracted becomes financially authoritative until a user reviews and confirms it.
- Accuracy, escalation rate, latency, and cost are measured on a manually labeled receipt corpus before any automatic acceptance is considered.

How this project is developed with AI coding tools:

- `AGENTS.md` encodes the domain invariants, package boundaries, trust boundaries, and verification expectations that apply to agents and humans alike.
- Decisions are recorded as ADRs before implementation, and [`docs/architecture.md`](docs/architecture.md) separates what is implemented from what is decided or still open.
- [`.agent/HANDOFF.md`](.agent/HANDOFF.md) gives every session a verified starting point instead of reconstructed context.
- Work is not done until lint, typecheck, and tests pass; the status table above only lists behavior those checks actually cover.

AI tools write code in this repository. The architecture, trade-offs, review, and verification are mine.

## Repository layout

| Path                   | Purpose                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `apps/mobile`          | Expo / React Native client                                  |
| `apps/api`             | Hono API on Cloudflare Workers                              |
| `packages/shared`      | Pure TypeScript domain logic and Valibot contracts          |
| `packages/db`          | Drizzle schema and migrations                               |
| `docs/architecture.md` | Architectural baseline and verified implementation snapshot |
| `docs/decisions`       | Architecture Decision Records                               |

## Getting started

Requires [Bun](https://bun.sh) 1.4.5 or newer and Node.js 22.13 or newer (the Expo 58 minimum; verified with Bun 1.4.5 and Node 26.14.0). Older Bun versions write only the binary `bun.lockb` and cannot update this repository's text `bun.lock`.

```bash
bun install

bun run lint       # Biome
bun run typecheck  # tsc --noEmit in all four workspaces
bun run test       # 161 shared + 75 tRPC + 186 API Vitest + 74 mobile bun:test cases

bun run start:api       # local Worker on 0.0.0.0:8787 (LAN-reachable)
bun run start:web       # Expo web on the LAN
bun run start:mobile    # Expo dev-client server on the LAN

bun run build:android   # prebuild + arm64-v8a debug APK
bun run install:android # install that APK over USB with adb
```

`start:web` and `start:mobile` read `apps/mobile/.env`; set
`EXPO_PUBLIC_API_URL=http://<Mac-LAN-IP>:8787` for a physical device. If you
open the web app from another device, also add that web origin to the API's
`WEB_ORIGIN`.

Start the mobile app once before typechecking a fresh checkout: Expo generates the gitignored `apps/mobile/expo-env.d.ts`, which the mobile TypeScript project needs.

Apply migrations to local D1 from `apps/api`:

```bash
bunx wrangler d1 migrations apply fairshare-db --local
```

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` (git-ignored, `chmod 600`) and fill in the Supabase project URL + JWKS URL, the local web origin, and a long random `RATE_LIMIT_PEPPER`. Do not commit real keys; token verification does not need a Supabase secret key.

Copy `apps/mobile/.env.example` to `apps/mobile/.env` and set the API URL, Supabase URL, and publishable key. Client auth, redirect URLs, CAPTCHA, and the Google provider setup are documented in [docs/auth-setup.md](docs/auth-setup.md).

Deployment is not set up: `apps/api/wrangler.jsonc` still contains a placeholder D1 `database_id`, and Wrangler is not authenticated.

## Next up

1. Complete the remaining Phase 0 items: add the native mobile redirect URLs and re-enable CAPTCHA in Supabase (see [docs/auth-setup.md](docs/auth-setup.md)). Web guest, Google OAuth, merge, and join are verified; native browser-return, magic-link retry, CAPTCHA, and device smoke tests remain.
2. Add the labeled receipt corpus/evaluation harness, evaluate the deterministic parser against representative receipts, then tune the quality gate and add vision-LLM escalation as a separate provider. The mobile capture/review-prefill flow is implemented (ADR-0019), as are the server-side Google Vision OCR adapter, private scan upload, deterministic parser, and guarded scan attachment (ADR-0017/0018); a synthetic-image live smoke succeeds.
3. Add account deletion, guest/account lifecycle cleanup, and guest-merge conflict-resolution UX, including same-item duplicate claims.
4. Create remote D1 and R2 resources and set up deployment.

## Documentation

- [Architecture baseline](docs/architecture.md)
- [Architecture Decision Records](docs/decisions/README.md)
- [Client authentication setup](docs/auth-setup.md)
