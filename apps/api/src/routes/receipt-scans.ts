import { createReceiptScan, findTripAccess } from "@fairshare/db";
import {
	idSchema,
	type ReceiptScanUploadResponse,
	receiptScanImageContentTypeSchema,
} from "@fairshare/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as v from "valibot";

import { requireAuthContext } from "../auth/middleware";
import { receiptScanImageKey } from "../extract/scan-storage";
import { ApiError } from "../http/errors";
import {
	inspectImage,
	MAX_RECEIPT_IMAGE_BYTES,
	MAX_RECEIPT_IMAGE_EDGE,
} from "../http/image";
import {
	checkRateLimit,
	DEFAULT_SCAN_UPLOAD_RATE_LIMIT,
	type RateLimitConfig,
} from "../http/rate-limit";
import type { AppContext, AppEnv } from "../types";

export interface ReceiptScanRouteOptions {
	readonly now: () => Date;
	readonly uploadRateLimit?: RateLimitConfig;
}

async function sha256HexBytes(value: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", value);
	let hex = "";
	for (const byte of new Uint8Array(digest)) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex;
}

function parseContentType(
	c: AppContext,
): v.InferOutput<typeof receiptScanImageContentTypeSchema> {
	const declared = c.req
		.header("content-type")
		?.split(";")[0]
		?.trim()
		.toLowerCase();
	const parsed = v.safeParse(receiptScanImageContentTypeSchema, declared);
	if (!parsed.success) {
		throw new ApiError(
			415,
			"unsupported_media_type",
			"Content-Type must be image/jpeg, image/png, or image/webp",
		);
	}
	return parsed.output;
}

export function createReceiptScanRoutes(
	options: ReceiptScanRouteOptions,
): Hono<AppEnv> {
	const router = new Hono<AppEnv>();

	router.use("*", async (c, next) => {
		c.header("Cache-Control", "no-store");
		await next();
	});

	router.post(
		"/:tripId/receipt-scans",
		bodyLimit({
			maxSize: MAX_RECEIPT_IMAGE_BYTES,
			onError: () => {
				throw new ApiError(
					413,
					"payload_too_large",
					"Receipt image is too large",
				);
			},
		}),
		async (c) => {
			const auth = requireAuthContext(c);
			const params = v.safeParse(idSchema, c.req.param("tripId"));
			if (!params.success) {
				throw new ApiError(404, "not_found", "Trip not found");
			}

			const access = await findTripAccess(c.get("db"), {
				tripId: params.output,
				principalId: auth.principal.id,
			});
			if (access === null) {
				throw new ApiError(404, "not_found", "Trip not found");
			}

			const now = options.now();
			const decision = await checkRateLimit(c.get("db"), {
				scope: "receipt.scan.upload",
				identifier: auth.principal.id,
				config: options.uploadRateLimit ?? DEFAULT_SCAN_UPLOAD_RATE_LIMIT,
				now,
				pepper: c.env.RATE_LIMIT_PEPPER,
			});
			if (!decision.allowed) {
				throw new ApiError(
					429,
					"rate_limited",
					"Too many receipt uploads; try again later",
					{ retryAfterSeconds: decision.retryAfterSeconds },
				);
			}

			const declaredType = parseContentType(c);

			let body: ArrayBuffer;
			try {
				body = await c.req.arrayBuffer();
			} catch {
				throw new ApiError(400, "bad_request", "Request body must be an image");
			}
			if (body.byteLength === 0) {
				throw new ApiError(400, "bad_request", "Image is empty");
			}
			if (body.byteLength > MAX_RECEIPT_IMAGE_BYTES) {
				throw new ApiError(
					413,
					"payload_too_large",
					"Receipt image is too large",
				);
			}

			const bytes = new Uint8Array(body);
			const image = inspectImage(bytes);
			if (image === null || image.contentType !== declaredType) {
				throw new ApiError(
					415,
					"unsupported_media_type",
					"Uploaded content is not a supported image",
				);
			}
			if (Math.max(image.width, image.height) > MAX_RECEIPT_IMAGE_EDGE) {
				throw new ApiError(
					400,
					"bad_request",
					"Image dimensions exceed the allowed limit",
				);
			}

			const scanId = crypto.randomUUID();
			const imageKey = receiptScanImageKey(scanId);
			await c.env.RECEIPTS.put(imageKey, bytes, {
				httpMetadata: { contentType: image.contentType },
			});

			try {
				await createReceiptScan(c.get("db"), {
					id: scanId,
					tripId: access.trip.id,
					createdByMemberId: access.member.id,
					imageKey,
					imageContentType: image.contentType,
					imageByteSize: bytes.byteLength,
					imageSha256: await sha256HexBytes(bytes),
					now,
				});
			} catch (error) {
				await c.env.RECEIPTS.delete(imageKey).catch(() => {
					// The database error is the useful failure; an orphan cleanup
					// failure must not replace it or include image data in a log.
				});
				throw error;
			}

			return c.json({ scanId } satisfies ReceiptScanUploadResponse, 201);
		},
	);

	return router;
}
