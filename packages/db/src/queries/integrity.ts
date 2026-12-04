import { inArray } from "drizzle-orm";

import type { TripMember } from "../schema";
import { tripMembers } from "../schema";
import type { Database } from "./identity";
import { getReceiptItem } from "./receipts";
import { getTrip } from "./trips";

/**
 * Query-layer cross-trip integrity checks.
 *
 * SQLite foreign keys prove that a claim's item and member exist and that a
 * settlement's members exist, but they cannot prove that both sides belong to
 * the same trip. These checks are the authorization-adjacent validation step a
 * mutation must run before writing `item_claims` or `settlements`; they are
 * read-only and must not be treated as authentication or membership
 * authorization on their own.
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

function uniqueIds(ids: readonly string[]): string[] {
	return [...new Set(ids)];
}

async function loadMembersById(
	db: Database,
	memberIds: readonly string[],
): Promise<Map<string, TripMember>> {
	if (memberIds.length === 0) {
		return new Map();
	}

	const rows = await db
		.select()
		.from(tripMembers)
		.where(inArray(tripMembers.id, [...memberIds]));
	const members = new Map<string, TripMember>();
	for (const member of rows) {
		members.set(member.id, member);
	}
	return members;
}

/**
 * Verifies that every claimed member resolves to the item's own trip.
 *
 * The check resolves the item through its receipt because `receipt_items` has
 * no `trip_id`. An empty `memberIds` list is valid (unclaiming an item) but the
 * item must still exist.
 */
export async function checkItemClaimIntegrity(
	db: Database,
	input: ItemClaimIntegrityInput,
): Promise<ItemClaimIntegrityResult> {
	const item = await getReceiptItem(db, input.itemId);
	if (item === null) {
		return { ok: false, reason: "item_not_found" };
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
 */
export async function checkSettlementIntegrity(
	db: Database,
	input: SettlementIntegrityInput,
): Promise<SettlementIntegrityResult> {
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
