import { describe, expect, test } from "bun:test";

import { ApiClientError } from "../auth/errors";
import {
	decodeBase64,
	describeScanFailure,
	describeScanRequestError,
	uploadReceiptScan,
} from "./scan";

describe("receipt scan base64 decoding", () => {
	test("decodes padded and unpadded image data", () => {
		expect([...decodeBase64("aGVsbG8=")]).toEqual([104, 101, 108, 108, 111]);
		expect([...decodeBase64("aGVsbG8")]).toEqual([104, 101, 108, 108, 111]);
		expect([...decodeBase64("AP8=")]).toEqual([0, 255]);
	});

	test("rejects malformed image data", () => {
		expect(() => decodeBase64("!!!!")).toThrow("Invalid base64");
		expect(() => decodeBase64("A")).toThrow("Invalid base64");
		expect(() => decodeBase64("AA=A")).toThrow("Invalid base64");
	});
});

describe("receipt scan upload", () => {
	test("uploads a JPEG body and returns the scan id", async () => {
		let capturedPath = "";
		let capturedInit: RequestInit | undefined;
		const upload = await uploadReceiptScan({
			authorizedFetch: async (path, init) => {
				capturedPath = path;
				capturedInit = init;
				return new Response(JSON.stringify({ scanId: "scan_1" }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			},
			tripId: "trip/with space",
			image: new Uint8Array([1, 2, 3]),
		});

		expect(upload.scanId).toBe("scan_1");
		expect(capturedPath).toBe("/trips/trip%2Fwith%20space/receipt-scans");
		expect(capturedInit?.method).toBe("POST");
		expect(capturedInit?.headers).toEqual({
			Accept: "application/json",
			"Content-Type": "image/jpeg",
		});
		expect(capturedInit?.body).toBeInstanceOf(ArrayBuffer);
		if (!(capturedInit?.body instanceof ArrayBuffer)) {
			throw new Error("upload body was not an ArrayBuffer");
		}
		expect([...new Uint8Array(capturedInit.body)]).toEqual([1, 2, 3]);
	});

	test("maps rate limiting and size failures to scan-specific copy", async () => {
		const limited = uploadReceiptScan({
			authorizedFetch: async () =>
				new Response(
					JSON.stringify({
						error: {
							code: "rate_limited",
							message: "Too many uploads",
							retryAfterSeconds: 42,
						},
					}),
					{ status: 429 },
				),
			tripId: "trip_1",
			image: new Uint8Array([1]),
		});
		await expect(limited).rejects.toMatchObject({
			userMessage: "Too many receipt uploads. Try again in 42 seconds.",
		});

		const tooLarge = uploadReceiptScan({
			authorizedFetch: async () => {
				throw new Error("should not be called for an oversized image");
			},
			tripId: "trip_1",
			image: new Uint8Array(8 * 1024 * 1024 + 1),
		});
		await expect(tooLarge).rejects.toMatchObject({
			userMessage: "That photo is too large to upload. Try a smaller photo.",
		});
	});

	test("rejects unexpected upload responses", async () => {
		const upload = uploadReceiptScan({
			authorizedFetch: async () =>
				new Response(JSON.stringify({ wrong: true }), { status: 201 }),
			tripId: "trip_1",
			image: new Uint8Array([1]),
		});
		await expect(upload).rejects.toMatchObject({
			userMessage: "The API returned an unexpected response. Try again.",
		});
	});
});

describe("receipt scan error copy", () => {
	test("describes failed scanner states and request errors", () => {
		expect(describeScanFailure("no_text")).toBe(
			"No text was found in the photo. Try a clearer photo.",
		);
		expect(describeScanFailure("configuration")).toContain(
			"not configured on the server",
		);
		expect(
			describeScanRequestError(
				new ApiClientError("network", {
					message: "offline",
					userMessage: "Cannot reach the FairShare API. Check your connection.",
				}),
			),
		).toBe("Cannot reach the FairShare API. Check your connection.");
	});
});
