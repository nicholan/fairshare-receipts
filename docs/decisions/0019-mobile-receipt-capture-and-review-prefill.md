# ADR-0019 — Mobile receipt capture and review prefill

- **Date:** 2026-12-15
- **Status:** Accepted (implemented 2026-12-15)
- **Relates to:** ADR-0005 (extraction contract), ADR-0006 (EUR only), ADR-0017 (scan upload/OCR), ADR-0018 (deterministic review drafts and scan attachment)

## Context

The server can privately upload a receipt image, run Google Vision OCR, parse stored observations into a non-authoritative `ReceiptReviewDraft`, and atomically attach an owned scan when creating a receipt (ADR-0017/0018). The mobile app had no picker/camera permission, no way to start that server flow, and the existing receipt editor could only be filled manually.

The mobile flow must stay entirely within the existing trust boundaries: the server remains authoritative for image validation, scan ownership, OCR, parsing, and receipt creation; extraction data only prefills the review form; and the user must still validate and explicitly create the receipt. The app is EUR-only and must never silently re-label a foreign-currency scan as EUR.

## Decision

### Expo-native capture and client preparation

- Add `expo-image-picker` and `expo-image-manipulator` at SDK 58-compatible versions, installed through `bunx expo install`. Configure `expo-image-picker` in `app.json` with photo/camera usage copy and disable its unnecessary Android microphone permission.
- Add a modal scan route at `receipt/scan`, launched from the trip's Receipts section. It requests camera or media-library permission on native, hides the camera action on web, and uses the OS picker for photo selection.
- Before upload, load the selected image with `ImageManipulator.manipulate` using a 2,400-pixel maximum width/height, save it as JPEG with compression `0.85`, and decode the resulting base64 data to bytes. The 2,400-pixel target preserves normal receipt legibility while keeping uploads and OCR inputs bounded; the server still enforces its own 8 MiB, content-type, magic-byte, and 6,000-pixel limits.
- Upload the bytes as a raw `image/jpeg` request through the auth context's `authorizedFetch`, which supplies the local bearer/cookie credential and its one 401 refresh/retry path. The body is an `ArrayBuffer`, not a stream, so the wrapper can replay it safely. No new upload endpoint or multipart contract is introduced.
- The client does not call Google Vision, receive raw OCR observations for this flow, or use a third-party scanning service. The photo and OCR text remain private; the local preview uses only the on-device URI and no image-download endpoint is added.

### Scan-to-editor handoff

- The scan screen shows progress for preparing, uploading, and reading. After `scan.process` succeeds it replaces itself with `receipt/new` and passes `scanId`; the editor queries the read-only `scan.parse` and prefills from `ReceiptReviewDraft`.
- If OCR fails or the request fails after an upload, the screen offers a retry of the OCR step and a manual-entry fallback that still carries the uploaded `scanId`. This matches the server's policy that uploaded, failed, and succeeded scans can be attached by their effective owner. Failure copy is derived from the shared scan error codes, never from provider messages.
- The editor shows the parser's deduplicated review notes above the form, maps missing values to blank fields, leaves `totalTouched` true when the parser found a total, and includes `scanId` only when creating a new receipt. If the prefill query fails, the user can still enter the receipt manually and the scan remains attachable. The form stays hidden until the prefill request settles so late data cannot overwrite typed input.
- `ReceiptReviewDraft` remains non-authoritative prefill. Every save must still pass the existing receipt draft validation and the server's creation/reconciliation checks. Issues are visible review notes, not financial validation; the app does not auto-accept a scan, auto-create a receipt, or infer a currency.
- The scan screen has no new server state and no migration. It adds no image download, signed URL, retention cleanup, quality gate, corpus evaluation, or LLM escalation.

### Verification scope

- Pure mobile helpers cover review-draft mapping, issue copy, base64 decoding, upload request construction, and scan-specific error mapping. The web export verifies the new route and native-module imports compile in the web bundle. No live provider call or native device UI smoke is part of this slice; the native client needs a rebuild to include the added native modules.

## Consequences

- Receipt scanning is reachable from the trip screen, and a user can still edit every parsed value before creating a receipt. Failed OCR does not discard the uploaded photo.
- Adding native modules requires a development/native rebuild; existing native projects are generated from `app.json` and must not be hand-edited. The new picker permission copy is part of the app config.
- Client preprocessing reduces upload size and memory pressure, but server validation remains the security boundary. A future server change to image limits should be reviewed against the mobile target.
- The mobile UI has no automated component test yet. The web bundle check and helper tests are the current automated coverage; device smoke should cover camera/library permissions, cancellation, HEIC conversion, large photos, upload/process failures, manual fallback, and prefill/issue rendering.
- No server contract or database schema changed. The remaining pipeline work is the labeled corpus, quality gate, and vision-LLM escalation.

## Alternatives Considered

- **Upload the original camera file:** rejected; large photos and HEIC/format variance increase upload failures and can exceed server limits.
- **Use multipart/form-data:** rejected; the existing raw upload route deliberately validates a single image body (ADR-0017), and no new contract is needed.
- **Add a separate scan preview/download endpoint:** deferred; the local URI is enough for the capture screen, and receipt image download remains a separate privacy/retention feature.
- **Auto-create a receipt from the parser draft:** rejected; extraction is untrusted and the existing review and validation contract must stay in the loop.
- **Merge capture into manual receipt entry:** rejected for navigation clarity; a dedicated modal can show capture/processing failures and retry/manual fallback without complicating the editor form.
