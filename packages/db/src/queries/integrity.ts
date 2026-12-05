import { eq, inArray } from "drizzle-orm";

import { settlements, tripMembers } from "../schema";
import { chunkValues } from "./batching";
import type { Database } from "./identity";
import { getReceiptItem } from "./receipts";
import { getTrip } from "./trips";

/**
 * Query-layer integrity checks for claims and settlements.
 *
 * SQLite foreign keys prove that a claim's item and member exist and that a
 * settlement's members exist, but they cannot prove that both sides belong to
 * the same trip. These checks are the validation step a mutation must run before
 * writing `item_claims` or `settlements`; they are read-only and must not be
 * treated as authentication or membership authorization on their own.
 *
 * D1 has no interactive transaction. A later `db.batch` makes the writes atomic
 * but does not include these reads, so callers must also ensure the checked
 * relationships cannot change before the write (no current mutation changes
 * them), and run authorization first.
 *
 * Failure results are deliberately data-only: the API layer maps them to its
 * public error contract without echoing internal ids.
 */

export interface ItemClaimIntegrityInput {
	readonly itemId: string;
	readonly memberIds: readonly string[];
}

export type ItemClaimIntegrityResult =
	| {
			readonly ok: true;
			readonly itemId: string;
			readonly tripId: string;
			/** Deduplicated member ids; empty means "clear the claim set". */
			readonly memberIds: readonly string[];
	  }
	| { readonly ok: false; readonly reason: "item_not_found" }
	| { readonly ok: false; readonly reason: "receipt_not_confirmed" }
	| {
			readonly ok: false;
			readonly reason: "member_not_found";
			readonly memberId: string;
	  }
	| {
			readonly ok: false;
			readonly reason: "member_not_in_trip";
			readonly memberId: string;
	  };

export interface SettlementIntegrityInput {
	readonly tripId: string;
	readonly fromMemberId: string;
	readonly toMemberId: string;
}

export type SettlementIntegrityResult =
	| { readonly ok: true; readonly tripId: string }
	| { readonly ok: false; readonly reason: "trip_not_found" }
	| {
			readonly ok: false;
			readonly reason: "member_not_found";
			readonly memberId: string;
	  }
	| {
			readonly ok: false;
			readonly reason: "member_not_in_trip";
			readonly memberId: string;
	  }
	| { readonly ok: false; readonly reason: "members_identical" };

interface MemberTrip {
	readonly id: string;
	readonly tripId: string;
}

function uniqueIds(ids: readonly string[]): string[] {
	return [...new Set(ids)];
}

async function loadMembersById(
	db: Database,
	memberIds: readonly string[],
): Promise<Map<string, MemberTrip>> {
	const members = new Map<string, MemberTrip>();

	for (const memberChunk of chunkValues(memberIds)) {
		const rows = await db
			.select({ id: tripMembers.id, tripId: tripMembers.tripId })
			.from(tripMembers)
			.where(inArray(tripMembers.id, memberChunk));
		for (const member of rows) {
			members.set(member.id, member);
		}
	}

	return members;
}

/**
 * Verifies that a claim targets a confirmed receipt and that every claimed
 * member resolves to the item's own trip.
 *
 * The check resolves the item through its receipt because `receipt_items` has
 * no `trip_id`. An empty `memberIds` list is valid (unclaiming an item) but the
 * item must still exist and its receipt must be confirmed. The check does not
 * reject removed or merged members; the mutation must apply that policy
 * separately (see ADR-0003).
 */
export async function checkItemClaimIntegrity(
	db: Database,
	input: ItemClaimIntegrityInput,
): Promise<ItemClaimIntegrityResult> {
	const item = await getReceiptItem(db, input.itemId);
	if (item === null) {
		return { ok: false, reason: "item_not_found" };
	}
	if (item.receipt.confirmedAt === null) {
		return { ok: false, reason: "receipt_not_confirmed" };
	}

	const memberIds = uniqueIds(input.memberIds);
	const members = await loadMembersById(db, memberIds);

	for (const memberId of memberIds) {
		const member = members.get(memberId);
		if (member === undefined) {
			return { ok: false, reason: "member_not_found", memberId };
		}
		if (member.tripId !== item.receipt.tripId) {
			return { ok: false, reason: "member_not_in_trip", memberId };
		}
	}

	return {
		ok: true,
		itemId: item.item.id,
		tripId: item.receipt.tripId,
		memberIds,
	};
}

/**
 * Verifies that a settlement's trip exists and that both members belong to that
 * exact trip. `settlements` stores `trip_id` plus two member foreign keys, but
 * no SQL constraint ties the three together.
 *
 * Removed members are not rejected: recording an old settlement is a separate
 * policy decision that the mutation must make.
 */
export async function checkSettlementIntegrity(
	db: Database,
	input: SettlementIntegrityInput,
): Promise<SettlementIntegrityResult> {
	// Reject identical ids before touching the database; the schema check is a
	// backstop, not the primary validation.
	if (input.fromMemberId === input.toMemberId) {
		return { ok: false, reason: "members_identical" };
	}

	const trip = await getTrip(db, input.tripId);
	if (trip === null) {
		return { ok: false, reason: "trip_not_found" };
	}

	const memberIds = [input.fromMemberId, input.toMemberId];
	const members = await loadMembersById(db, memberIds);

	for (const memberId of memberIds) {
		const member = members.get(memberId);
		if (member === undefined) {
			return { ok: false, reason: "member_not_found", memberId };
		}
		if (member.tripId !== input.tripId) {
			return { ok: false, reason: "member_not_in_trip", memberId };
		}
	}

	return { ok: true, tripId: input.tripId };
}

/**
 * Reports whether a trip has any recorded settlement. ADR-0012 uses this as a
 * freeze guard: once a settlement exists, claim and payment-share mutations are
 * rejected until a separate settlement lifecycle can preserve that history.
 */
export async function hasTripSettlements(
	db: Database,
	tripId: string,
): Promise<boolean> {
	const [row] = await db
		.select({ id: settlements.id })
		.from(settlements)
		.where(eq(settlements.tripId, tripId))
		.limit(1);
	return row !== undefined;
}
