# ADR-0018 — Deterministic receipt review drafts and scan attachment

- **Date:** 2026-12-15
- **Status:** Accepted (implemented 2026-12-15)
- **Relates to:** ADR-0005 (extraction contract), ADR-0006 (EUR only), ADR-0012 (payer shares and receipt review), ADR-0017 (private scan upload and OCR)

## Context

ADR-0017 added private receipt-image upload, Google Vision OCR, and provider-neutral observations, but the stored observations had no consumer. A scanned receipt could not prefill the manual review editor, and a receipt could not keep its scanned image. The existing `receiptExtractionSchema` is complete-only: it requires at least one item, a total, and an explicit currency, with no partial or issue representation. It is also the authoritative complete-extraction contract, so loosening it for UI prefill would blur the boundary between review data and financial data.

The project needs a deterministic parser before LLM assistance can be evaluated. That parser must handle ordinary receipts, preserve uncertainty, never invent missing values, and never convert or guess a currency. The parser result is a review aid, not a financially authoritative receipt. Receipt creation must also attach the uploaded scan without allowing two concurrent requests to share one scan or leaking an R2 key in receipt DTOs.

## Decision

### A separate, non-authoritative review draft

- Add `receiptReviewDraftSchema` in `packages/shared/src/schemas/review.ts`. It is separate from `receiptExtractionSchema` and the receipt draft/create/update contracts.
- The draft contains nullable merchant, purchase date, explicit EUR currency evidence, items, extras, total, and a bounded array of stable review issues. Item descriptions are present when enough text was recognized; quantity and money fields may be null.
- The review draft is display/prefill data only. It is not persisted as a receipt, cannot feed balances, and must be edited and validated through the existing receipt draft contracts before a receipt can be created. `receiptExtractionSchema` remains complete-only and authoritative for complete extraction.
- Currency is never guessed. The draft's `currency` is `"EUR"` only when the OCR text contains explicit EUR evidence (`€`, `EUR`, or `EURO`). An unsupported marker (`$`, `£`, other ISO codes, or `kr`) produces an `unsupported_currency` issue; missing evidence produces `currency_not_found`. Amounts are not converted.
- Review issue codes are stable, client-safe values (missing geometry, currency evidence, ambiguous date, missing/ambiguous total, missing items, ambiguous item, unresolved unit price, ambiguous amount, and reconciliation mismatch). There are no raw provider messages in the draft.

### Deterministic parser

- Add a pure parser in `packages/shared/src/parsing/receipt.ts`, exported from the shared package.
- Line reconstruction first clusters words by normalized geometry and orders each line left to right. If any word on a page lacks usable geometry, that page falls back to paragraph/word order and emits `missing_geometry`.
- Label matching is deterministic and normalized (case-insensitive, accent-insensitive, punctuation-separated). Initial labels cover English, Finnish, and Swedish total, subtotal, tax/VAT, tip, service-charge, and discount terms. A label-like item description does not become a summary line unless the remaining tokens are only amounts, currency/annotation terms.
- Amounts are parsed through the existing integer-cent `parseAmountToCents` helper. No floating-point money arithmetic is introduced. Grouped separators and currency suffixes are retained according to that helper's explicit rules; ambiguous values are rejected rather than guessed.
- Explicit date formats are ISO `YYYY-MM-DD` and day-first dotted `DD.MM.YYYY`; slash dates and multiple distinct dates produce `ambiguous_date` and leave the date empty.
- Items initially cover clear single-column description-plus-price lines. A leading `N x` quantity is parsed when present; a unit price is derived only when the total divides evenly into integer cents. Otherwise the unit price stays null with `item_unit_price_missing`. Complex layouts remain review issues rather than invented structure.
- Totals are accepted only when the recognized total values are unique. Multiple distinct totals produce `ambiguous_total` and no total. Missing totals, items, and reconciliation mismatches produce explicit issues. No missing total is fabricated from the sum of items.
- Extras and discounts are parsed from explicit labels; discount magnitudes are stored as non-negative cents. Reconciliation uses the existing shared helper when a total and items are present.
- The parser does not claim universal receipt-layout coverage. Its limits are explicit and testable; the labeled corpus and quality gate remain future work.

### Read-only parsing endpoint

- Add `scan.parse({ scanId })` as a protected tRPC query. It is read-only: it loads the stored normalized observations from private R2 and returns `{ scanId, draft }`.
- Only the active member whose effective principal owns the scan may parse it. The scan must have status `succeeded`; an uploaded, failed, or processing scan returns a conflict.
- Parsing does not call Google Vision, consume the provider rate limit, or write the scan status. Re-running the parser after parser changes is cheap and does not require another paid OCR call.
- The API validates the parser result against the shared review schema before returning it. No raw provider response or observation payload crosses the client boundary for this operation.

### Attaching a scan to a receipt

- Extend `receipt.create` with optional `scanId`. The scan must belong to the same trip, be owned by the caller's effective principal, be unattached, and not be `processing`. Uploaded, succeeded, and failed scans may be attached so the user can retain the photo when OCR failed and they entered the receipt manually.
- Creation of a receipt from a scan and the scan-to-receipt link happen in one guarded D1 batch: the receipt insert selects from an attachable scan row, the item insert is guarded by the inserted receipt, and the scan update sets `receipt_id` only while it is still null. If the guard no longer matches, no receipt is created and the API returns a conflict.
- The batch sets `receipts.image_key` from the scan and `receipt_scans.receipt_id` to the new receipt. Both columns already existed from ADR-0017 and earlier migrations, so no migration is required.
- Receipt detail and summary DTOs continue to omit `image_key`; no download or signed-URL route is added in this slice.
- A scan can be attached only once. A retry with the same `scanId` is a conflict rather than a duplicate receipt.

## Consequences

- The app can now obtain a structured, partial receipt review draft without adding mobile dependencies or calling an LLM, and a created receipt can retain its private image.
- `receiptExtractionSchema` remains complete-only; the review draft is an explicit presentation contract, not a replacement. Future LLM output must still converge on the complete contract before becoming financial data.
- The parser's label sets, date assumptions, and line heuristics are heuristics over observed text. Their limitations are recorded in issue codes and must be measured against the future receipt corpus before automatic acceptance or confidence thresholds.
- No new dependency, migration, remote operation, or deployment is required by this decision.
- The next product slice is mobile capture/review prefill and issue display. Quality-gate thresholds, corpus evaluation, LLM escalation, image download, and scan-retention cleanup remain future work.

## Alternatives Considered

- **Loosen `receiptExtractionSchema`:** rejected; it would make partial UI prefill look like an authoritative complete extraction and weaken the existing contract.
- **Fill missing values with defaults:** rejected; defaults would invent totals, prices, dates, or currency.
- **Store parsed drafts in D1:** deferred; the parser is deterministic and cheap over stored observations, so recomputing avoids another mutable artifact. A future cache can be added if measurements justify it.
- **Read-check-write attachment:** rejected; two concurrent creates could both pass the read and attach one scan. The guarded batch makes the attachment conditional at write time.
- **Require a succeeded OCR scan for attachment:** rejected for the first slice; losing the photo after a failed OCR run is worse than allowing manual entry with the image attached.
- **Call the vision LLM for ambiguous fields now:** rejected; the deterministic parser and labeled-corpus baseline should come first.
