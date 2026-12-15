import { env } from "cloudflare:test";
import { type Database, getReceipt, getReceiptScan } from "@fairshare/db";
import {
	type OcrObservationSet,
	type ReceiptDetail,
	receiptScanParseResultSchema,
	receiptScanProcessResultSchema,
	receiptScanUploadResponseSchema,
	type TripDetail,
	type TripJoinCodeResponse,
} from "@fairshare/shared";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { describe, expect, test } from "vitest";

import {
	type OcrProvider,
	OcrProviderError,
	type OcrProviderImage,
	type OcrProviderOutput,
} from "../src/extract/ocr/provider";
import { createTestApp, readError } from "./auth-helpers";
import {
	createSession,
	readSuccess,
	readTrpcError,
	trpcGet,
	trpcPost,
} from "./trpc-helpers";

let ipCounter = 80;

function makeDb(): Database {
	return drizzle(env.DB);
}

function nextIp(): string {
	ipCounter += 1;
	return `192.0.2.${ipCounter % 240}`;
}

function writeU32BE(bytes: Uint8Array, offset: number, value: number): void {
	bytes[offset] = (value >>> 24) & 0xff;
	bytes[offset + 1] = (value >>> 16) & 0xff;
	bytes[offset + 2] = (value >>> 8) & 0xff;
	bytes[offset + 3] = value & 0xff;
}

function pngBytes(width = 100, height = 200): Uint8Array {
	const bytes = new Uint8Array(24);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	bytes[11] = 13;
	bytes.set([0x49, 0x48, 0x44, 0x52], 12);
	writeU32BE(bytes, 16, width);
	writeU32BE(bytes, 20, height);
	return bytes;
}

function makeProvider(
	recognize: (
		image: OcrProviderImage,
	) => Promise<OcrProviderOutput> | OcrProviderOutput,
): OcrProvider & { calls: number } {
	const provider: OcrProvider & { calls: number } = {
		calls: 0,
		async recognize(image) {
			provider.calls += 1;
			return recognize(image);
		},
	};
	return provider;
}

const observations: OcrObservationSet = {
	version: 1,
	provider: "google_vision",
	providerVersion: "v1",
	model: "DOCUMENT_TEXT_DETECTION",
	text: "Coffee 3.50",
	pages: [
		{
			width: 100,
			height: 200,
			blocks: [
				{
					paragraphs: [
						{
							words: [
								{
									text: "Coffee",
									boundingBox: {
										x: 100_000,
										y: 100_000,
										width: 200_000,
										height: 100_000,
									},
								},
							],
						},
					],
				},
			],
		},
	],
};

const rawResponse = JSON.stringify({
	raw_response_only_sentinel: "must stay in R2",
});

function makeObservationSet(lines: readonly string[]): OcrObservationSet {
	return {
		version: 1,
		provider: "google_vision",
		providerVersion: "v1",
		model: "DOCUMENT_TEXT_DETECTION",
		text: lines.join("\n"),
		pages: [
			{
				width: 1_000,
				height: 1_000,
				blocks: lines.map((line, lineIndex) => ({
					paragraphs: [
						{
							words: line
								.split(/\s+/)
								.filter((word) => word.length > 0)
								.map((text, wordIndex) => ({
									text,
									boundingBox: {
										x: 50_000 + wordIndex * 90_000,
										y: 100_000 + lineIndex * 70_000,
										width: 80_000,
										height: 40_000,
									},
								})),
						},
					],
				})),
			},
		],
	};
}

const parsedObservations = makeObservationSet([
	"FAIRSHARE CAFE",
	"2026-12-15",
	"Coffee 3.50",
	"Sandwich 7.00",
	"TOTAL €10.50",
]);

async function createTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcPost(app, token, "trip.create", {
			name: "Scan trip",
			currency: "EUR",
			hostName: "Host",
		}),
	);
}

async function joinTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	hostToken: string,
	tripId: string,
): Promise<TripDetail> {
	const joinCode = await readSuccess<TripJoinCodeResponse>(
		await trpcGet(app, hostToken, "trip.getJoinCode", { tripId }),
	);
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{ code: joinCode.code, displayName: "Guest" },
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

async function uploadImage(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	bytes: Uint8Array = pngBytes(),
	contentType = "image/png",
): Promise<Response> {
	return app.request(
		`/trips/${tripId}/receipt-scans`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": contentType,
			},
			body: bytes,
		},
		env,
	);
}

async function uploadScan(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<string> {
	const response = await uploadImage(app, token, tripId);
	expect(response.status).toBe(201);
	const body = v.parse(receiptScanUploadResponseSchema, await response.json());
	return body.scanId;
}

async function processScan(
	app: ReturnType<typeof createTestApp>,
	token: string,
	scanId: string,
) {
	const response = await trpcPost(app, token, "scan.process", { scanId });
	expect(response.status).toBe(200);
	return v.parse(
		receiptScanProcessResultSchema,
		await readSuccess<unknown>(response),
	);
}

function createReceiptWithScan(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	scanId: string,
): Promise<Response> {
	return trpcPost(app, token, "receipt.create", {
		tripId,
		scanId,
		items: [
			{
				description: "Coffee",
				quantity: 1,
				unitPriceCents: 350,
				totalCents: 350,
			},
		],
		totalCents: 350,
	});
}

describe("receipt scan upload and OCR processing", () => {
	test("stores the image privately and caches a successful OCR result", async () => {
		const provider = makeProvider((image) => {
			expect(image.contentType).toBe("image/png");
			return { observations, rawResponse };
		});
		const app = createTestApp({ ocrProvider: provider });
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const bytes = pngBytes();
		const scanId = await uploadScan(app, host.token, trip.id);

		const db = makeDb();
		const uploaded = await getReceiptScan(db, scanId);
		expect(uploaded).not.toBeNull();
		if (uploaded === null) {
			throw new Error("Scan was not created");
		}
		expect(uploaded.status).toBe("uploaded");
		expect(uploaded.imageContentType).toBe("image/png");
		expect(uploaded.imageByteSize).toBe(bytes.byteLength);
		expect(uploaded.imageSha256).toMatch(/^[a-f0-9]{64}$/);
		const storedImage = await env.RECEIPTS.get(uploaded.imageKey);
		expect(storedImage).not.toBeNull();

		const first = await processScan(app, host.token, scanId);
		expect(first.status).toBe("succeeded");
		if (first.status !== "succeeded") {
			throw new Error("Expected a successful scan");
		}
		expect(provider.calls).toBe(1);
		expect(first.observations).toEqual(observations);
		expect(JSON.stringify(first)).not.toContain("raw_response_only_sentinel");

		const completed = await getReceiptScan(db, scanId);
		expect(completed).not.toBeNull();
		if (completed === null) {
			throw new Error("Scan disappeared");
		}
		expect(completed.status).toBe("succeeded");
		expect(completed.provider).toBe("google_vision");
		expect(completed.providerVersion).toBe("v1");
		expect(completed.providerModel).toBe("DOCUMENT_TEXT_DETECTION");
		if (
			completed.rawResponseKey === null ||
			completed.observationsKey === null
		) {
			throw new Error("Completed scan is missing artifact keys");
		}
		expect(
			await (await env.RECEIPTS.get(completed.rawResponseKey))?.text(),
		).toBe(rawResponse);
		expect(
			await (await env.RECEIPTS.get(completed.observationsKey))?.json(),
		).toEqual(observations);

		const second = await processScan(app, host.token, scanId);
		expect(provider.calls).toBe(1);
		expect(second).toEqual(first);
	});

	test("parses a succeeded scan from stored observations without another OCR call", async () => {
		const provider = makeProvider(() => ({
			observations: parsedObservations,
			rawResponse,
		}));
		const app = createTestApp({ ocrProvider: provider });
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const scanId = await uploadScan(app, host.token, trip.id);

		const processed = await processScan(app, host.token, scanId);
		expect(processed.status).toBe("succeeded");
		expect(provider.calls).toBe(1);

		const response = await trpcGet(app, host.token, "scan.parse", { scanId });
		expect(response.status).toBe(200);
		const parsed = v.parse(
			receiptScanParseResultSchema,
			await readSuccess<unknown>(response),
		);
		expect(parsed).toEqual({
			scanId,
			draft: {
				merchant: "FAIRSHARE CAFE",
				purchasedAt: "2026-12-15",
				currency: "EUR",
				items: [
					{
						description: "Coffee",
						quantity: 1,
						unitPriceCents: 350,
						totalCents: 350,
					},
					{
						description: "Sandwich",
						quantity: 1,
						unitPriceCents: 700,
						totalCents: 700,
					},
				],
				taxCents: null,
				tipCents: null,
				serviceChargeCents: null,
				discountCents: null,
				totalCents: 1050,
				issues: [],
			},
		});
		expect(provider.calls).toBe(1);
	});

	test("rejects parse until OCR succeeds and allows a failed scan to be attached manually", async () => {
		const provider = makeProvider(() => {
			throw new OcrProviderError("timeout", "simulated timeout");
		});
		const app = createTestApp({ ocrProvider: provider });
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const scanId = await uploadScan(app, host.token, trip.id);

		const notProcessed = await trpcGet(app, host.token, "scan.parse", {
			scanId,
		});
		expect(notProcessed.status).toBe(409);
		expect((await readTrpcError(notProcessed)).error.data.apiError?.code).toBe(
			"conflict",
		);

		const failed = await processScan(app, host.token, scanId);
		expect(failed.status).toBe("failed");
		const parseFailed = await trpcGet(app, host.token, "scan.parse", {
			scanId,
		});
		expect(parseFailed.status).toBe(409);

		const created = await createReceiptWithScan(
			app,
			host.token,
			trip.id,
			scanId,
		);
		expect(created.status).toBe(200);
		const receipt = await readSuccess<ReceiptDetail>(created);
		const db = makeDb();
		const storedReceipt = await getReceipt(db, receipt.id);
		const storedScan = await getReceiptScan(db, scanId);
		expect(storedReceipt?.imageKey).toBe(storedScan?.imageKey);
		expect(storedScan?.receiptId).toBe(receipt.id);
		expect("imageKey" in receipt).toBe(false);
	});

	test("attaches a scan only once and keeps the attachment private", async () => {
		const app = createTestApp({
			ocrProvider: makeProvider(() => ({
				observations: parsedObservations,
				rawResponse,
			})),
		});
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const scanId = await uploadScan(app, host.token, trip.id);

		const created = await createReceiptWithScan(
			app,
			host.token,
			trip.id,
			scanId,
		);
		expect(created.status).toBe(200);
		const receipt = await readSuccess<ReceiptDetail>(created);
		expect(receipt).not.toHaveProperty("imageKey");
		expect(receipt.items).toEqual([
			{
				id: expect.any(String),
				description: "Coffee",
				quantity: 1,
				unitPriceCents: 350,
				totalCents: 350,
				sortOrder: 0,
			},
		]);
		const db = makeDb();
		const storedReceipt = await getReceipt(db, receipt.id);
		const storedScan = await getReceiptScan(db, scanId);
		expect(storedReceipt?.imageKey).toBe(storedScan?.imageKey);
		expect(storedScan?.receiptId).toBe(receipt.id);

		const reused = await createReceiptWithScan(
			app,
			host.token,
			trip.id,
			scanId,
		);
		expect(reused.status).toBe(409);
		expect((await readTrpcError(reused)).error.data.apiError?.code).toBe(
			"conflict",
		);
	});

	test("rejects unauthenticated, non-member, invalid, and oversized uploads", async () => {
		const app = createTestApp({
			ocrProvider: makeProvider(() => ({ observations, rawResponse })),
		});
		const host = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);

		const unauthenticated = await app.request(
			`/trips/${trip.id}/receipt-scans`,
			{
				method: "POST",
				headers: { "Content-Type": "image/png" },
				body: pngBytes(),
			},
			env,
		);
		expect(unauthenticated.status).toBe(401);

		const nonMember = await uploadImage(app, outsider.token, trip.id);
		expect(nonMember.status).toBe(404);

		const wrongType = await uploadImage(
			app,
			host.token,
			trip.id,
			new TextEncoder().encode("plain text"),
			"text/plain",
		);
		expect(wrongType.status).toBe(415);
		expect((await readError(wrongType)).error.code).toBe(
			"unsupported_media_type",
		);

		const wrongMagic = await uploadImage(
			app,
			host.token,
			trip.id,
			new TextEncoder().encode("not an image"),
			"image/png",
		);
		expect(wrongMagic.status).toBe(415);

		const overDimension = await uploadImage(
			app,
			host.token,
			trip.id,
			pngBytes(6_001, 10),
		);
		expect(overDimension.status).toBe(400);

		const empty = await uploadImage(app, host.token, trip.id, new Uint8Array());
		expect(empty.status).toBe(400);
	});

	test("allows only the uploader to process a scan", async () => {
		const app = createTestApp({
			ocrProvider: makeProvider(() => ({ observations, rawResponse })),
		});
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinTrip(app, guest.token, host.token, trip.id);
		const scanId = await uploadScan(app, host.token, trip.id);

		const forbidden = await trpcPost(app, guest.token, "scan.process", {
			scanId,
		});
		expect(forbidden.status).toBe(404);
		const error = await readTrpcError(forbidden);
		expect(error.error.data.apiError?.code).toBe("not_found");

		const guestReceipt = await createReceiptWithScan(
			app,
			guest.token,
			trip.id,
			scanId,
		);
		expect(guestReceipt.status).toBe(404);

		const allowed = await processScan(app, host.token, scanId);
		expect(allowed.status).toBe("succeeded");

		const guestParse = await trpcGet(app, guest.token, "scan.parse", {
			scanId,
		});
		expect(guestParse.status).toBe(404);
	});

	test("records provider failures and allows an explicit retry", async () => {
		let attempts = 0;
		const provider = makeProvider(() => {
			attempts += 1;
			if (attempts === 1) {
				throw new OcrProviderError("timeout", "simulated timeout");
			}
			return { observations, rawResponse };
		});
		const app = createTestApp({ ocrProvider: provider });
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const scanId = await uploadScan(app, host.token, trip.id);

		const failed = await processScan(app, host.token, scanId);
		expect(failed).toEqual({
			scanId,
			status: "failed",
			observations: null,
			errorCode: "timeout",
		});
		const db = makeDb();
		const failedRow = await getReceiptScan(db, scanId);
		expect(failedRow?.status).toBe("failed");
		expect(failedRow?.errorCode).toBe("timeout");

		const retried = await processScan(app, host.token, scanId);
		expect(retried.status).toBe("succeeded");
		expect(provider.calls).toBe(2);
	});

	test("rate-limits uploads", async () => {
		const app = createTestApp({
			ocrProvider: makeProvider(() => ({ observations, rawResponse })),
			scanUploadRateLimit: { limit: 1, windowMs: 60_000 },
		});
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		expect((await uploadImage(app, host.token, trip.id)).status).toBe(201);
		const limited = await uploadImage(app, host.token, trip.id);
		expect(limited.status).toBe(429);
		expect((await readError(limited)).error.code).toBe("rate_limited");
		expect(limited.headers.get("Retry-After")).not.toBeNull();
	});

	test("rate-limits provider calls and returns retry metadata through tRPC", async () => {
		const provider = makeProvider(() => {
			throw new OcrProviderError("unavailable", "simulated outage");
		});
		const app = createTestApp({
			ocrProvider: provider,
			scanProcessRateLimit: { limit: 1, windowMs: 60_000 },
		});
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const scanId = await uploadScan(app, host.token, trip.id);

		const first = await processScan(app, host.token, scanId);
		expect(first.status).toBe("failed");
		expect(provider.calls).toBe(1);

		const second = await trpcPost(app, host.token, "scan.process", { scanId });
		expect(second.status).toBe(429);
		const body = await readTrpcError(second);
		expect(body.error.data.apiError?.code).toBe("rate_limited");
		expect(body.error.data.apiError?.retryAfterSeconds).toBeGreaterThan(0);
		expect(provider.calls).toBe(1);
	});
});
