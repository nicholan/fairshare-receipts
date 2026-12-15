import {
	apiErrorSchema,
	type ReceiptScanErrorCode,
	type ReceiptScanUploadResponse,
	receiptScanUploadResponseSchema,
} from "@fairshare/shared";
import * as v from "valibot";

import { ApiClientError } from "../auth/errors";
import { toApiClientError } from "../trpc/errors";
import type { AuthorizedFetch } from "../trpc/fetch";

/** Client-side target used before uploading; the API still validates independently. */
export const SCAN_IMAGE_MAX_EDGE = 2400;
export const SCAN_IMAGE_COMPRESSION = 0.85;
/** Mirrors the server's raw upload limit for a faster, clearer local failure. */
export const MAX_SCAN_UPLOAD_BYTES = 8 * 1024 * 1024;

const BASE64_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Value(char: string): number {
	return BASE64_ALPHABET.indexOf(char);
}

/**
 * Decodes the manipulator's base64 output without relying on `atob`, which is
 * not guaranteed to exist in every React Native runtime.
 */
export function decodeBase64(input: string): Uint8Array {
	const cleaned = input.replace(/\s+/g, "");
	if (cleaned.length % 4 === 1) {
		throw new Error("Invalid base64 image data");
	}
	const padded = cleaned.padEnd(
		cleaned.length + ((4 - (cleaned.length % 4)) % 4),
		"=",
	);
	const padding = padded.endsWith("==") ? 2 : padded.endsWith("=") ? 1 : 0;
	const output = new Uint8Array((padded.length / 4) * 3 - padding);
	let offset = 0;

	for (let index = 0; index < padded.length; index += 4) {
		const group = padded.slice(index, index + 4);
		const c0 = group.slice(0, 1);
		const c1 = group.slice(1, 2);
		const c2 = group.slice(2, 3);
		const c3 = group.slice(3, 4);
		const isLast = index + 4 === padded.length;
		const pad2 = c2 === "=";
		const pad3 = c3 === "=";
		if ((pad2 || pad3) && !isLast) {
			throw new Error("Invalid base64 image data");
		}
		if (pad2 && !pad3) {
			throw new Error("Invalid base64 image data");
		}
		const v0 = base64Value(c0);
		const v1 = base64Value(c1);
		const v2 = pad2 ? 0 : base64Value(c2);
		const v3 = pad3 ? 0 : base64Value(c3);
		if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
			throw new Error("Invalid base64 image data");
		}
		output[offset] = (v0 << 2) | (v1 >> 4);
		offset += 1;
		if (!pad2) {
			output[offset] = ((v1 & 15) << 4) | (v2 >> 2);
			offset += 1;
		}
		if (!pad3) {
			output[offset] = ((v2 & 3) << 6) | v3;
			offset += 1;
		}
	}

	return output;
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

function uploadErrorMessage(
	code: string | null,
	status: number,
	retryAfterSeconds: number | null,
): string {
	switch (code) {
		case "rate_limited":
			return retryAfterSeconds === null
				? "Too many receipt uploads. Wait a moment and try again."
				: `Too many receipt uploads. Try again in ${retryAfterSeconds} seconds.`;
		case "payload_too_large":
			return "That photo is too large to upload. Try a smaller photo.";
		case "unsupported_media_type":
			return "Choose a JPEG, PNG, or WebP photo.";
		case "not_found":
			return "That trip wasn't found, or you no longer have access.";
		case "unauthorized":
			return "Your session has expired. Please sign in again.";
		case "bad_request":
			return "That photo could not be read. Choose another image.";
		default:
			return status === 413
				? "That photo is too large to upload. Try a smaller photo."
				: "Could not upload the photo. Try again.";
	}
}

async function uploadError(response: Response): Promise<ApiClientError> {
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// Use the status and headers below.
	}
	const parsed = v.safeParse(apiErrorSchema, body);
	const error = parsed.success ? parsed.output.error : null;
	const retryAfterHeader = Number.parseInt(
		response.headers.get("Retry-After") ?? "",
		10,
	);
	const retryAfterSeconds =
		error?.retryAfterSeconds ??
		(Number.isInteger(retryAfterHeader) && retryAfterHeader > 0
			? retryAfterHeader
			: null);

	return new ApiClientError("http", {
		message:
			error?.message ?? `Receipt scan upload failed with ${response.status}`,
		userMessage: uploadErrorMessage(
			error?.code ?? null,
			response.status,
			retryAfterSeconds,
		),
		status: response.status,
		code: error?.code,
		retryAfterSeconds: retryAfterSeconds ?? undefined,
	});
}

export interface UploadReceiptScanInput {
	readonly authorizedFetch: AuthorizedFetch;
	readonly tripId: string;
	readonly image: Uint8Array;
}

/**
 * Uploads a resized JPEG to the private receipt-scan route. The local-session
 * wrapper handles bearer/cookie auth and one session refresh/retry, so the
 * upload body must remain replayable (an ArrayBuffer, not a stream).
 */
export async function uploadReceiptScan(
	input: UploadReceiptScanInput,
): Promise<ReceiptScanUploadResponse> {
	if (input.image.byteLength > MAX_SCAN_UPLOAD_BYTES) {
		throw new ApiClientError("http", {
			message: "Receipt scan image exceeded the client upload limit",
			userMessage: "That photo is too large to upload. Try a smaller photo.",
			status: 413,
			code: "payload_too_large",
		});
	}
	if (input.image.byteLength === 0) {
		throw new ApiClientError("http", {
			message: "Receipt scan image was empty",
			userMessage: "That photo could not be read. Choose another image.",
			status: 400,
			code: "bad_request",
		});
	}

	const response = await input.authorizedFetch(
		`/trips/${encodeURIComponent(input.tripId)}/receipt-scans`,
		{
			method: "POST",
			headers: {
				Accept: "application/json",
				"Content-Type": "image/jpeg",
			},
			body: bytesToArrayBuffer(input.image),
		},
	);
	if (!response.ok) {
		throw await uploadError(response);
	}

	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// Fall through to the shared response validation error.
	}
	const parsed = v.safeParse(receiptScanUploadResponseSchema, body);
	if (!parsed.success) {
		throw new ApiClientError("invalid_response", {
			message: "Receipt scan upload response did not match the shared schema",
			userMessage: "The API returned an unexpected response. Try again.",
			status: response.status,
		});
	}
	return parsed.output;
}

/** Maps upload, processing, and parse failures to user-safe scan copy. */
export function describeScanRequestError(
	error: unknown,
	fallback = "Could not complete the scan. Try again.",
): string {
	if (error instanceof ApiClientError) {
		return error.userMessage;
	}
	const normalized = toApiClientError(error);
	if (normalized === null) {
		return fallback;
	}
	if (normalized.kind === "network") {
		return normalized.userMessage;
	}
	switch (normalized.code) {
		case "rate_limited":
			return normalized.retryAfterSeconds === null
				? "Too many scan requests. Wait a moment and try again."
				: `Too many scan requests. Try again in ${normalized.retryAfterSeconds} seconds.`;
		case "unauthorized":
			return "Your session has expired. Please sign in again.";
		case "not_found":
			return "That scan or trip wasn't found.";
		case "conflict":
			return "That scan is already attached or still processing.";
		case "payload_too_large":
			return "That photo is too large to upload. Try a smaller photo.";
		case "unsupported_media_type":
			return "Choose a JPEG, PNG, or WebP photo.";
		default:
			return fallback;
	}
}

/** Maps a failed scan result to copy for the capture screen. */
export function describeScanFailure(code: ReceiptScanErrorCode): string {
	switch (code) {
		case "configuration":
			return "Receipt scanning is not configured on the server. You can enter the receipt manually.";
		case "invalid_image":
			return "The photo could not be read. Try another photo.";
		case "invalid_response":
			return "The scanner returned an unexpected result. Try again.";
		case "no_text":
			return "No text was found in the photo. Try a clearer photo.";
		case "rate_limited":
			return "The scanner is busy. Wait a moment and try again.";
		case "storage_error":
			return "The scan could not be stored. Try again.";
		case "timeout":
			return "Scanning took too long. Try again.";
		case "unavailable":
			return "Receipt scanning is unavailable right now. Try again or enter the receipt manually.";
	}
}
