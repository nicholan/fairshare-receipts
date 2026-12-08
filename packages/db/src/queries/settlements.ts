import { and, desc, eq, isNull } from "drizzle-orm";

import type { Settlement } from "../schema";
import { settlements } from "../schema";
import type { Database } from "./identity";

/**
 * Settlement ledger queries (ADR-0016).
 *
 * Rows are append-only financial history. A correction is a soft void, never an
 * update to the amount or members and never a delete. The service performs
 * authorization, the cross-trip integrity check, the active/distinct-principal
 * policy, and the outstanding-balance cap before calling these helpers; these
 * queries do not validate domain policy.
 */

export interface CreateSettlementInput {
	readonly id: string;
	readonly tripId: string;
	readonly fromMemberId: string;
	readonly toMemberId: string;
	readonly amountCents: number;
	readonly recordedAt: Date;
	/** The recorder; nullable only for rows that predate ADR-0016. */
	readonly createdByMemberId: string | null;
}

export async function getSettlement(
	db: Database,
	settlementId: string,
): Promise<Settlement | null> {
	const [row] = await db
		.select()
		.from(settlements)
		.where(eq(settlements.id, settlementId))
		.limit(1);
	return row ?? null;
}

/**
 * Reads a trip's settlement history newest first. Netting must use every row,
 * so the query has no limit; the API applies its response cap after netting.
 * Voided rows are returned so the client can show the correction history.
 */
export async function listTripSettlements(
	db: Database,
	tripId: string,
): Promise<Settlement[]> {
	return db
		.select()
		.from(settlements)
		.where(eq(settlements.tripId, tripId))
		.orderBy(desc(settlements.recordedAt), desc(settlements.id));
}

export async function createSettlement(
	db: Database,
	input: CreateSettlementInput,
): Promise<Settlement> {
	const [row] = await db
		.insert(settlements)
		.values({
			id: input.id,
			tripId: input.tripId,
			fromMemberId: input.fromMemberId,
			toMemberId: input.toMemberId,
			amountCents: input.amountCents,
			recordedAt: input.recordedAt,
			createdByMemberId: input.createdByMemberId,
		})
		.returning();
	if (row === undefined) {
		throw new Error("Settlement insert returned no row");
	}
	return row;
}

/**
 * Voids one settlement if it is still active. A concurrent or repeated void
 * affects no rows and returns null, so the caller can treat it as idempotent
 * without overwriting the original void metadata. Rows are never deleted.
 */
export async function voidSettlement(
	db: Database,
	input: {
		readonly settlementId: string;
		readonly voidedByMemberId: string;
		readonly now: Date;
	},
): Promise<Settlement | null> {
	const [row] = await db
		.update(settlements)
		.set({
			voidedAt: input.now,
			voidedByMemberId: input.voidedByMemberId,
		})
		.where(
			and(eq(settlements.id, input.settlementId), isNull(settlements.voidedAt)),
		)
		.returning();
	return row ?? null;
}
