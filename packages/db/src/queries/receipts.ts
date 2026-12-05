import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";

import type { Receipt, ReceiptItem, ReceiptPaymentShare } from "../schema";
import {
	receiptItems,
	receiptPaymentShares,
	receipts,
	settlements,
} from "../schema";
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

/** Returns a receipt's line items in display order. */
export async function listReceiptItems(
	db: Database,
	receiptId: string,
): Promise<ReceiptItem[]> {
	return db
		.select()
		.from(receiptItems)
		.where(eq(receiptItems.receiptId, receiptId))
		.orderBy(asc(receiptItems.sortOrder), asc(receiptItems.id));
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

export interface CreateReceiptItemInput {
	readonly id: string;
	readonly description: string;
	readonly quantity: number;
	readonly unitPriceCents: number;
	readonly totalCents: number;
	readonly sortOrder: number;
}

export interface CreateReceiptWithItemsInput {
	readonly id: string;
	readonly tripId: string;
	readonly createdByMemberId: string;
	readonly merchant: string | null;
	readonly purchasedAt: string | null;
	readonly taxCents: number;
	readonly tipCents: number;
	readonly serviceChargeCents: number;
	readonly discountCents: number;
	readonly totalCents: number;
	readonly now: Date;
	readonly items: readonly CreateReceiptItemInput[];
}

/**
 * Inserts a receipt and all of its items in one D1 batch. The caller generates
 * ids, validates the trip membership, and verifies that the computed total is
 * not negative; this query only persists the reviewed draft.
 */
export async function createReceiptWithItems(
	db: Database,
	input: CreateReceiptWithItemsInput,
): Promise<void> {
	if (input.items.length === 0) {
		throw new Error("A receipt requires at least one item");
	}

	await db.batch([
		db.insert(receipts).values({
			id: input.id,
			tripId: input.tripId,
			createdByMemberId: input.createdByMemberId,
			merchant: input.merchant,
			purchasedAt: input.purchasedAt,
			taxCents: input.taxCents,
			tipCents: input.tipCents,
			serviceChargeCents: input.serviceChargeCents,
			discountCents: input.discountCents,
			totalCents: input.totalCents,
			confirmedAt: null,
			createdAt: input.now,
			updatedAt: input.now,
		}),
		db.insert(receiptItems).values(
			input.items.map((item) => ({
				id: item.id,
				receiptId: input.id,
				description: item.description,
				quantity: item.quantity,
				unitPriceCents: item.unitPriceCents,
				totalCents: item.totalCents,
				sortOrder: item.sortOrder,
			})),
		),
	]);
}

/**
 * Confirms a receipt only when every financial invariant holds at write time.
 *
 * This is deliberately one conditional UPDATE rather than a read followed by a
 * write: D1 has no interactive transaction, so the items, extras, payment
 * shares, item existence, positive total, and settlement-free trip must all be
 * checked in the same statement that sets `confirmed_at`. A concurrent edit or
 * settlement therefore makes the update affect zero rows instead of confirming
 * an inconsistent receipt.
 */
export async function confirmReceiptIfConsistent(
	db: Database,
	input: { readonly receiptId: string; readonly now: Date },
): Promise<boolean> {
	const itemsTotal = sql`COALESCE((SELECT SUM(${receiptItems.totalCents}) FROM ${receiptItems} WHERE ${receiptItems.receiptId} = ${receipts.id}), 0)`;
	const sharesTotal = sql`COALESCE((SELECT SUM(${receiptPaymentShares.amountCents}) FROM ${receiptPaymentShares} WHERE ${receiptPaymentShares.receiptId} = ${receipts.id}), 0)`;

	const rows = await db
		.update(receipts)
		.set({ confirmedAt: input.now, updatedAt: input.now })
		.where(
			and(
				eq(receipts.id, input.receiptId),
				isNull(receipts.confirmedAt),
				gt(receipts.totalCents, 0),
				sql`${receipts.totalCents} = ${itemsTotal} + ${receipts.taxCents} + ${receipts.tipCents} + ${receipts.serviceChargeCents} - ${receipts.discountCents}`,
				sql`${receipts.totalCents} = ${sharesTotal}`,
				sql`EXISTS (SELECT 1 FROM ${receiptItems} WHERE ${receiptItems.receiptId} = ${receipts.id})`,
				sql`NOT EXISTS (SELECT 1 FROM ${settlements} WHERE ${settlements.tripId} = ${receipts.tripId})`,
			),
		)
		.returning({ id: receipts.id });

	return rows.length > 0;
}
