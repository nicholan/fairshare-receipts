# ADR-0017 — Server-side Google Vision OCR with private scan uploads

- **Date:** 2026-12-15
- **Status:** Accepted (implemented 2026-12-15)
- **Relates to:** ADR-0005 (extraction contract), ADR-0006 (EUR only), ADR-0007/0008 (identity), ADR-0009 (tRPC contract boundary)

## Context

The receipt flow already supports manual draft creation, review, confirmation, claims, balances, and settlements, but the [extraction contract](0005-receipt-extraction-contract.md) was the only implemented part of the OCR pipeline. The Worker had an unused `RECEIPTS` R2 binding and `receipts.image_key` column, and no upload route, OCR adapter, scan persistence, or private image storage.

The intended pipeline remains staged: OCR → deterministic parser → quality checks → targeted vision-LLM escalation → explicit user review. This decision covers only the first server-side slice: accepting a receipt image, invoking one OCR provider, and persisting provider-neutral observations. It deliberately does not add the parser, mobile capture UI, receipt attachment, quality gate, or LLM escalation.

Google Cloud Vision was chosen as the initial provider for a simple server-side raw OCR boundary: its `DOCUMENT_TEXT_DETECTION` response retains word-level geometry and confidence, supports the languages relevant to this project, and can be called from a Worker with a small REST request. The provider remains behind a provider-neutral interface so another OCR implementation can be evaluated later.

## Decision

### Server-side OCR and a narrow REST upload exception

- OCR runs in the API Worker, not on the mobile client. Provider credentials stay server-side, output is validated at the server boundary, and web and native share one path.
- Image upload is `POST /trips/:tripId/receipt-scans` with a raw binary body. This is a deliberate narrow REST exception to the normal tRPC domain transport (ADR-0009): the tRPC route keeps its small JSON body limit, and base64-encoding image bytes into JSON would add size and parsing overhead.
- The upload route requires a local session, verifies active membership in the trip, and applies a per-principal upload rate limit. It accepts JPEG, PNG, or WebP, checks the declared content type against the file's magic bytes and header dimensions, and enforces an 8 MiB body cap and a 6,000-pixel longest-edge cap.
- The server generates the scan id and R2 object key. Client filenames never appear in stored keys. The image is written to private R2, then the D1 scan row is inserted; if the insert fails, the route makes a best-effort R2 delete. No public image URL is issued.
- An image is processed through the tRPC mutation `scan.process({ scanId })`. Only the active trip member whose effective principal created the scan may process it. The scan row is claimed with a conditional status update before the provider is called, so concurrent requests do not both make a paid OCR call. A successful scan returns its cached observations; a failed scan may be retried explicitly. Cached successes do not consume the provider rate limit.
- The OCR provider call has a 15-second timeout and no automatic retry. Provider failures become sanitized scan error codes. Raw provider error bodies, receipt text, image bytes, API keys, and outbound URLs are not logged.

### Initial provider request

- Use Google Cloud Vision `images:annotate` with exactly one `DOCUMENT_TEXT_DETECTION` feature per image. No other feature is requested.
- No `languageHints` are sent initially. The receipts may mix Finnish, Swedish, and English, and Google notes that hints for Latin-script text can hurt when wrong. Hints remain an evaluation-driven tuning option, not a default.
- The API key is supplied as the server-only `GOOGLE_VISION_API_KEY` Worker secret. It is restricted to the Cloud Vision API; it is never included in the mobile bundle.
- The adapter checks both HTTP status and a per-image `responses[0].error`, validates the returned structure, and maps it into the shared observation contract. It does not expose vendor response types outside `apps/api`.

### Provider-neutral observations

- Add a separate shared OCR observation contract (`packages/shared/src/schemas/ocr.ts`) rather than stretching the complete-only `receiptExtractionSchema`:
  - versioned metadata: provider, provider version, model;
  - normalized pages containing blocks, paragraphs, and words;
  - normalized integer bounding boxes on a 0..1,000,000 page coordinate system;
  - optional word/paragraph/block confidence, detected language, and normalized break hints;
  - bounded page, block, paragraph, word, and text limits.
- Missing or invalid optional geometry/confidence is dropped during mapping rather than trusting malformed provider data. A mapped observation set must pass the shared schema before it is stored or returned.
- The raw Google response and the normalized observation JSON are both written to private R2. The scan row stores only keys and safe metadata, not OCR text. Keeping both artifacts allows parser changes and evaluation without paying for OCR again.
- Live Vision responses can omit `word.text`, providing characters through `symbols`, and can attach the detected break to the final symbol. The adapter derives the word text from symbols and falls back to the last symbol's break hint; a fixture covers this shape.
- Confidence is untrusted provider output, not a calibrated probability. Observations are not a valid receipt candidate and are never used for allocations.

### Scan persistence and status

- Migration `0010` adds `receipt_scans` with trip, creator member, nullable future `receipt_id`, image metadata, sha256, status, provider metadata, raw/observation object keys, sanitized error code, and timestamps.
- Statuses are `uploaded → processing → succeeded | failed`. `failed` rows require an error code; `succeeded` rows require both artifact keys. A failed scan can be explicitly reclaimed for retry.
- Upload and processing have separate per-principal rate limits. The R2 layout is server-generated under `receipt-scans/<scanId>/` for the original image, raw provider response, and normalized observations.
- This slice does not attach a scan to a receipt. `receipt_scans.receipt_id` and the existing `receipts.image_key` are left for the parser/review slice, which will set them atomically when a reviewed scan becomes a receipt.
- Unattached/failed scan cleanup is not implemented yet. A retention rule must be added before this becomes a long-lived storage path.

### Scope boundary

- Not included: deterministic parser, partial receipt-candidate contract, receipt creation/attachment changes, mobile capture/review UI, image download endpoint, quality gate, evaluation corpus, LLM escalation, remote deployment, and remote D1 migrations.
- The complete-only candidate contract remains unchanged. The partial-candidate design is still open and must be resolved before OCR results can prefill the mobile editor.

## Consequences

- `GOOGLE_VISION_API_KEY` is required for processing, not for upload. Without it, `scan.process` records a `configuration` failure and returns a failed scan result rather than calling the provider or pretending success.
- Adding OCR introduces a third-party data-processing path for receipt images. Deployments must assess Google Cloud data handling, retention, and region choices before sending real user receipts.
- The API now has a verified media upload boundary and a provider adapter; both are covered by fixture/fake-provider tests, not live provider calls in CI.
- Migration `0010` is applied to local D1 only. No remote migration, R2 operation, or deployment is part of this decision.
- The next slice should add the deterministic parser and mobile review flow, then the labeled corpus/evaluation harness and quality gate, before a separate vision-LLM escalation adapter is introduced.

## Alternatives Considered

- **On-device OCR:** rejected for this slice; it would fragment web/native behavior and still require the image server-side for escalation and collaboration.
- **Receipt-specific extraction APIs:** deferred as benchmarks; using their field extraction would bypass the deterministic parser and evaluation work this project is intended to build.
- **Vision LLM as the primary OCR:** rejected; it lacks word-level geometry/confidence and makes the quality gate and error attribution harder.
- **Base64 upload through tRPC:** rejected; binary media does not fit the small JSON tRPC body contract.
- **Store raw OCR text in D1:** rejected; raw/engine artifacts belong in private R2, while D1 keeps only bounded metadata and keys.
