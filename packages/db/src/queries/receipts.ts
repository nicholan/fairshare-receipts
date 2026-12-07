import {
	and,
	asc,
	desc,
	eq,
	gt,
	isNotNull,
	isNull,
	type SQL,
	sql,
} from "drizzle-orm";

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

/** Lists only confirmed receipts; drafts never contribute to balances. */
export async function listConfirmedReceiptsForTrip(
	db: Database,
	tripId: string,
): Promise<Receipt[]> {
	return db
		.select()
		.from(receipts)
		.where(and(eq(receipts.tripId, tripId), isNotNull(receipts.confirmedAt)))
		.orderBy(asc(receipts.createdAt), asc(receipts.id));
}

export interface ReceiptSummaryRow {
	readonly receipt: Receipt;
	readonly itemCount: number;
	readonly itemsCents: number;
}

/**
 * Lists a trip's receipts newest first, with just enough aggregates for the
 * list screen. The caller supplies `limit + 1` when it needs to detect
 * truncation.
 */
export async function listReceiptSummariesForTrip(
	db: Database,
	input: { readonly tripId: string; readonly limit: number },
): Promise<ReceiptSummaryRow[]> {
	// Drizzle strips table qualifiers in select-list SQL, so the outer
	// reference is written explicitly; both identifiers are static schema names.
	const itemCount = sql<number>`(SELECT COUNT(*) FROM ${receiptItems} WHERE ${receiptItems.receiptId} = "receipts"."id")`;
	const itemsCents = sql<number>`COALESCE((SELECT SUM(${receiptItems.totalCents}) FROM ${receiptItems} WHERE ${receiptItems.receiptId} = "receipts"."id"), 0)`;

	return db
		.select({ receipt: receipts, itemCount, itemsCents })
		.from(receipts)
		.where(eq(receipts.tripId, input.tripId))
		.orderBy(desc(receipts.createdAt), desc(receipts.id))
		.limit(input.limit);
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
 * Replaces a draft receipt's editable fields and full item list in one D1
 * batch. Every statement is guarded by the same "receipt is unconfirmed and
 * the trip has no settlement" predicate, so a concurrent confirmation (or a
 * settlement) makes the whole batch a no-op instead of leaving new items on a
 * locked receipt. The batch is atomic; the returned boolean reports whether the
 * guard matched.
 *
 * The service must still validate authorization, trip membership, the
 * non-negative computed total, and whether a total change should clear the
 * existing payment shares. Claims cannot exist on a draft (ADR-0012), so
 * replacing the items does not orphan claim rows.
 */
export interface UpdateReceiptDraftInput {
	readonly receiptId: string;
	readonly merchant: string | null;
	readonly purchasedAt: string | null;
	readonly taxCents: number;
	readonly tipCents: number;
	readonly serviceChargeCents: number;
	readonly discountCents: number;
	readonly totalCents: number;
	readonly now: Date;
	readonly items: readonly CreateReceiptItemInput[];
	/** A changed total invalidates payment shares allocated against the old one. */
	readonly clearPaymentShares: boolean;
}

function itemValuesTuple(item: CreateReceiptItemInput, receiptId: string): SQL {
	return sql`(${item.id}, ${receiptId}, ${item.description}, ${item.quantity}, ${item.unitPriceCents}, ${item.totalCents}, ${item.sortOrder})`;
}

export async function updateReceiptDraft(
	db: Database,
	input: UpdateReceiptDraftInput,
): Promise<boolean> {
	const [firstItem, ...restItems] = input.items;
	if (firstItem === undefined) {
		throw new Error("A receipt requires at least one item");
	}

	const draftIsEditable = sql`EXISTS (
		SELECT 1 FROM ${receipts}
		WHERE ${receipts.id} = ${input.receiptId}
			AND ${receipts.confirmedAt} IS NULL
			AND NOT EXISTS (
				SELECT 1 FROM ${settlements}
				WHERE ${settlements.tripId} = ${receipts.tripId}
			)
	)`;

	// One INSERT ... SELECT over a VALUES table keeps the whole item list in a
	// single statement, so the guard applies to every row. SQLite names the
	// columns of an unnamed VALUES subquery `column1`, `column2`, and so on.
	const itemValues = restItems.reduce(
		(values, item) => sql`${values}, ${itemValuesTuple(item, input.receiptId)}`,
		itemValuesTuple(firstItem, input.receiptId),
	);

	const insertItems = db.insert(receiptItems).select(
		db
			.select({
				id: sql<string>`column1`.as("id"),
				receiptId: sql<string>`column2`.as("receipt_id"),
				description: sql<string>`column3`.as("description"),
				quantity: sql<number>`column4`.as("quantity"),
				unitPriceCents: sql<number>`column5`.as("unit_price_cents"),
				totalCents: sql<number>`column6`.as("total_cents"),
				sortOrder: sql<number>`column7`.as("sort_order"),
			})
			.from(sql`(VALUES ${itemValues})`)
			.where(draftIsEditable),
	);

	const updateHeader = db
		.update(receipts)
		.set({
			merchant: input.merchant,
			purchasedAt: input.purchasedAt,
			taxCents: input.taxCents,
			tipCents: input.tipCents,
			serviceChargeCents: input.serviceChargeCents,
			discountCents: input.discountCents,
			totalCents: input.totalCents,
			updatedAt: input.now,
		})
		.where(
			and(
				eq(receipts.id, input.receiptId),
				isNull(receipts.confirmedAt),
				sql`NOT EXISTS (SELECT 1 FROM ${settlements} WHERE ${settlements.tripId} = ${receipts.tripId})`,
			),
		)
		.returning({ id: receipts.id });

	const deleteItems = db
		.delete(receiptItems)
		.where(and(eq(receiptItems.receiptId, input.receiptId), draftIsEditable));

	if (input.clearPaymentShares) {
		const [updated] = await db.batch([
			updateHeader,
			deleteItems,
			db
				.delete(receiptPaymentShares)
				.where(
					and(
						eq(receiptPaymentShares.receiptId, input.receiptId),
						draftIsEditable,
					),
				),
			insertItems,
		]);
		return updated.length > 0;
	}

	const [updated] = await db.batch([updateHeader, deleteItems, insertItems]);
	return updated.length > 0;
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
