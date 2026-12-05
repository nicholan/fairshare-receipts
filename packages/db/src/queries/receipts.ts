import { asc, eq } from "drizzle-orm";

import type { Receipt, ReceiptItem, ReceiptPaymentShare } from "../schema";
import { receiptItems, receiptPaymentShares, receipts } from "../schema";
import type { Database } from "./identity";

export interface ReceiptItemWithReceipt {
	readonly item: ReceiptItem;
	readonly receipt: Receipt;
}

export async function getReceipt(
	db: Database,
	receiptId: string,
): Promise<Receipt | null> {
	const [receipt] = await db
		.select()
		.from(receipts)
		.where(eq(receipts.id, receiptId))
		.limit(1);
	return receipt ?? null;
}

export async function listReceiptsForTrip(
	db: Database,
	tripId: string,
): Promise<Receipt[]> {
	return db
		.select()
		.from(receipts)
		.where(eq(receipts.tripId, tripId))
		.orderBy(asc(receipts.createdAt), asc(receipts.id));
}

/**
 * Resolves an item together with its receipt. Receipt items do not carry a
 * `trip_id`, so claim integrity must join through the receipt to find it.
 */
export async function getReceiptItem(
	db: Database,
	itemId: string,
): Promise<ReceiptItemWithReceipt | null> {
	const [row] = await db
		.select({ item: receiptItems, receipt: receipts })
		.from(receiptItems)
		.innerJoin(receipts, eq(receipts.id, receiptItems.receiptId))
		.where(eq(receiptItems.id, itemId))
		.limit(1);
	return row ?? null;
}

export interface ReceiptPaymentShareInput {
	readonly memberId: string;
	readonly amountCents: number;
}

/** Returns a receipt's payment shares in stable member-id order. */
export async function listReceiptPaymentShares(
	db: Database,
	receiptId: string,
): Promise<ReceiptPaymentShare[]> {
	return db
		.select()
		.from(receiptPaymentShares)
		.where(eq(receiptPaymentShares.receiptId, receiptId))
		.orderBy(asc(receiptPaymentShares.memberId));
}

/**
 * Replaces the full payment-share set in one D1 batch. The API service must
 * validate authorization, receipt state, active members, and the exact sum
 * before calling this; SQLite cannot express the cross-row sum invariant.
 */
export async function replaceReceiptPaymentShares(
	db: Database,
	input: {
		readonly receiptId: string;
		readonly shares: readonly ReceiptPaymentShareInput[];
	},
): Promise<void> {
	const removeExisting = db
		.delete(receiptPaymentShares)
		.where(eq(receiptPaymentShares.receiptId, input.receiptId));

	if (input.shares.length === 0) {
		await removeExisting;
		return;
	}

	await db.batch([
		removeExisting,
		db.insert(receiptPaymentShares).values(
			input.shares.map((share) => ({
				receiptId: input.receiptId,
				memberId: share.memberId,
				amountCents: share.amountCents,
			})),
		),
	]);
}
