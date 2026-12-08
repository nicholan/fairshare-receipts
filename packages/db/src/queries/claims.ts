import { and, asc, eq, sql } from "drizzle-orm";

import type { ItemClaim } from "../schema";
import { itemClaimEvents, itemClaims, receiptItems } from "../schema";
import type { Database } from "./identity";

/**
 * Active item claims and their append-only audit events (ADR-0012).
 *
 * `item_claims` remains the authoritative active-state table. Every accepted
 * claim or removal transition is written in one D1 batch with its
 * `item_claim_events` row, so a failed statement does not leave state and
 * history out of sync. The API service performs authorization and the confirmed
 * receipt gate before calling these helpers. Recorded settlements do not block
 * claim changes (ADR-0016): the settlement ledger is netted separately.
 *
 * A `claimed` event is inserted unconditionally in the same batch as the claim
 * insert. If a concurrent request already inserted the claim, the unique
 * primary key aborts the whole batch, including the event, and the service
 * treats the request as idempotent.
 *
 * For removals the event is inserted first with an `INSERT ... SELECT` that
 * only produces a row while the active claim still exists. A concurrent loser
 * therefore writes neither a second event nor a no-op delete.
 */

export interface ClaimTransitionInput {
	readonly eventId: string;
	readonly itemId: string;
	readonly memberId: string;
	readonly actorMemberId: string;
	readonly now: Date;
}

export type ClaimRemovalAction = "unclaimed" | "moderated_removed";

export async function getItemClaim(
	db: Database,
	input: { readonly itemId: string; readonly memberId: string },
): Promise<ItemClaim | null> {
	const [claim] = await db
		.select()
		.from(itemClaims)
		.where(
			and(
				eq(itemClaims.itemId, input.itemId),
				eq(itemClaims.memberId, input.memberId),
			),
		)
		.limit(1);
	return claim ?? null;
}

/** Inserts an active claim and its `claimed` audit event atomically. */
export async function addItemClaim(
	db: Database,
	input: ClaimTransitionInput,
): Promise<void> {
	await db.batch([
		db.insert(itemClaims).values({
			itemId: input.itemId,
			memberId: input.memberId,
			createdAt: input.now,
		}),
		db.insert(itemClaimEvents).values({
			id: input.eventId,
			itemId: input.itemId,
			memberId: input.memberId,
			action: "claimed",
			actorMemberId: input.actorMemberId,
			createdAt: input.now,
		}),
	]);
}

/**
 * Deletes the active claim and appends the matching removal event atomically.
 * The event is conditional on the claim still existing at the start of the
 * batch, which keeps retries and concurrent removals from duplicating history.
 */
export async function removeItemClaim(
	db: Database,
	input: ClaimTransitionInput & { readonly action: ClaimRemovalAction },
): Promise<void> {
	const activeClaim = and(
		eq(itemClaims.itemId, input.itemId),
		eq(itemClaims.memberId, input.memberId),
	);

	const appendEvent = db.insert(itemClaimEvents).select(
		db
			.select({
				id: sql<string>`${input.eventId}`.as("id"),
				itemId: itemClaims.itemId,
				memberId: itemClaims.memberId,
				action: sql<ClaimRemovalAction>`${input.action}`.as("action"),
				actorMemberId: sql<string>`${input.actorMemberId}`.as(
					"actor_member_id",
				),
				createdAt: sql<number>`${input.now.getTime()}`.as("created_at"),
			})
			.from(itemClaims)
			.where(activeClaim),
	);

	await db.batch([appendEvent, db.delete(itemClaims).where(activeClaim)]);
}

export interface ReceiptItemClaim {
	readonly itemId: string;
	readonly memberId: string;
	readonly createdAt: Date;
}

/** Lists the active claims on every item of one receipt. */
export async function listReceiptItemClaims(
	db: Database,
	receiptId: string,
): Promise<ReceiptItemClaim[]> {
	return db
		.select({
			itemId: itemClaims.itemId,
			memberId: itemClaims.memberId,
			createdAt: itemClaims.createdAt,
		})
		.from(itemClaims)
		.innerJoin(receiptItems, eq(receiptItems.id, itemClaims.itemId))
		.where(eq(receiptItems.receiptId, receiptId))
		.orderBy(asc(itemClaims.itemId), asc(itemClaims.memberId));
}
