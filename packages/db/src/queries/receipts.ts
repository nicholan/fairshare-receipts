import { asc, eq } from "drizzle-orm";

import type { Receipt, ReceiptItem } from "../schema";
import { receiptItems, receipts } from "../schema";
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
