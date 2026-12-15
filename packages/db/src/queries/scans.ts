import { and, eq, or } from "drizzle-orm";

import type { ReceiptScan } from "../schema";
import { receiptScans } from "../schema";
import type { Database } from "./identity";

export interface CreateReceiptScanInput {
	readonly id: string;
	readonly tripId: string;
	readonly createdByMemberId: string;
	readonly imageKey: string;
	readonly imageContentType: ReceiptScan["imageContentType"];
	readonly imageByteSize: number;
	readonly imageSha256: string;
	readonly now: Date;
}

/**
 * Inserts a scan whose image has already been stored in R2. The route owns the
 * ordering and best-effort R2 cleanup when this insert fails.
 */
export async function createReceiptScan(
	db: Database,
	input: CreateReceiptScanInput,
): Promise<ReceiptScan> {
	const [created] = await db
		.insert(receiptScans)
		.values({
			id: input.id,
			tripId: input.tripId,
			createdByMemberId: input.createdByMemberId,
			imageKey: input.imageKey,
			imageContentType: input.imageContentType,
			imageByteSize: input.imageByteSize,
			imageSha256: input.imageSha256,
			status: "uploaded",
			createdAt: input.now,
			updatedAt: input.now,
		})
		.returning();

	if (created === undefined) {
		throw new Error("Receipt scan was not inserted");
	}
	return created;
}

export async function getReceiptScan(
	db: Database,
	scanId: string,
): Promise<ReceiptScan | null> {
	const [scan] = await db
		.select()
		.from(receiptScans)
		.where(eq(receiptScans.id, scanId))
		.limit(1);
	return scan ?? null;
}

/**
 * Atomically moves an uploaded or failed scan into processing. Only the caller
 * that claims the row may call the OCR provider, which keeps concurrent
 * requests from making duplicate paid calls. A previously failed attempt's
 * artifacts are cleared because the retry may use a different provider result.
 */
export async function claimReceiptScanForProcessing(
	db: Database,
	input: { readonly scanId: string; readonly now: Date },
): Promise<ReceiptScan | null> {
	const [claimed] = await db
		.update(receiptScans)
		.set({
			status: "processing",
			provider: null,
			providerVersion: null,
			providerModel: null,
			rawResponseKey: null,
			observationsKey: null,
			errorCode: null,
			updatedAt: input.now,
		})
		.where(
			and(
				eq(receiptScans.id, input.scanId),
				or(
					eq(receiptScans.status, "uploaded"),
					eq(receiptScans.status, "failed"),
				),
			),
		)
		.returning();
	return claimed ?? null;
}

export interface CompleteReceiptScanInput {
	readonly scanId: string;
	readonly provider: string;
	readonly providerVersion: string;
	readonly providerModel: string;
	readonly rawResponseKey: string;
	readonly observationsKey: string;
	readonly now: Date;
}

export async function completeReceiptScan(
	db: Database,
	input: CompleteReceiptScanInput,
): Promise<ReceiptScan | null> {
	const [completed] = await db
		.update(receiptScans)
		.set({
			status: "succeeded",
			provider: input.provider,
			providerVersion: input.providerVersion,
			providerModel: input.providerModel,
			rawResponseKey: input.rawResponseKey,
			observationsKey: input.observationsKey,
			errorCode: null,
			updatedAt: input.now,
		})
		.where(
			and(
				eq(receiptScans.id, input.scanId),
				eq(receiptScans.status, "processing"),
			),
		)
		.returning();
	return completed ?? null;
}

export async function failReceiptScan(
	db: Database,
	input: {
		readonly scanId: string;
		readonly errorCode: string;
		readonly now: Date;
	},
): Promise<ReceiptScan | null> {
	const [failed] = await db
		.update(receiptScans)
		.set({
			status: "failed",
			errorCode: input.errorCode,
			rawResponseKey: null,
			observationsKey: null,
			updatedAt: input.now,
		})
		.where(
			and(
				eq(receiptScans.id, input.scanId),
				eq(receiptScans.status, "processing"),
			),
		)
		.returning();
	return failed ?? null;
}
