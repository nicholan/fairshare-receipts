import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Trip, TripMember } from "../schema";
import { principalMerges, tripMembers, trips } from "../schema";
import { chunkValues } from "./batching";
import type { Database } from "./identity";

export interface TripAccess {
	readonly trip: Trip;
	readonly member: TripMember;
}

export interface PrincipalTripMembership {
	readonly trip: Trip;
	readonly member: TripMember;
}

/** A principal-keyed view of one per-trip membership row. */
export interface TripMemberPrincipal {
	readonly tripId: string;
	readonly memberId: string;
	readonly principalId: string;
}

interface TripMemberPrincipalRow {
	readonly tripId: string;
	readonly memberId: string;
	readonly principalId: string | null;
	readonly mergedIntoMemberId: string | null;
}

function compareIds(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

function uniqueSortedIds(ids: readonly string[]): string[] {
	return [...new Set(ids)].sort();
}

/**
 * Resolves a principal's active membership in one trip. A removed member has no
 * access even though the row is retained for history.
 */
export async function findTripAccess(
	db: Database,
	input: { readonly tripId: string; readonly principalId: string },
): Promise<TripAccess | null> {
	const [row] = await db
		.select({ trip: trips, member: tripMembers })
		.from(tripMembers)
		.innerJoin(trips, eq(trips.id, tripMembers.tripId))
		.where(
			and(
				eq(tripMembers.tripId, input.tripId),
				eq(tripMembers.principalId, input.principalId),
				isNull(tripMembers.removedAt),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function getTrip(
	db: Database,
	tripId: string,
): Promise<Trip | null> {
	const [trip] = await db
		.select()
		.from(trips)
		.where(eq(trips.id, tripId))
		.limit(1);
	return trip ?? null;
}

export interface CreateTripWithHostInput {
	readonly tripId: string;
	readonly name: string;
	readonly currency: Trip["currency"];
	readonly joinCode: string;
	readonly joinCodeExpiresAt: Date;
	readonly hostMemberId: string;
	readonly hostPrincipalId: string;
	readonly hostDisplayName: string;
	readonly now: Date;
}

/**
 * Inserts a trip and its host membership in one D1 batch. The caller generates
 * the ids, display name, and join code; a unique join-code collision aborts the
 * whole batch, so a failed create leaves no trip or orphan member. Every new
 * membership has a principal (ADR-0010).
 */
export async function createTripWithHost(
	db: Database,
	input: CreateTripWithHostInput,
): Promise<void> {
	await db.batch([
		db.insert(trips).values({
			id: input.tripId,
			name: input.name,
			currency: input.currency,
			joinCode: input.joinCode,
			joinCodeExpiresAt: input.joinCodeExpiresAt,
			createdAt: input.now,
		}),
		db.insert(tripMembers).values({
			id: input.hostMemberId,
			tripId: input.tripId,
			principalId: input.hostPrincipalId,
			displayName: input.hostDisplayName,
			isHost: true,
			joinedAt: input.now,
		}),
	]);
}

/**
 * Resolves a trip by its current join code. The code is unique; a miss returns
 * null without revealing whether the code was malformed, expired, or simply
 * absent.
 */
export async function findTripByJoinCode(
	db: Database,
	joinCode: string,
): Promise<Trip | null> {
	const [trip] = await db
		.select()
		.from(trips)
		.where(eq(trips.joinCode, joinCode))
		.limit(1);
	return trip ?? null;
}

/** Finds a principal's membership in a trip, including a removed row. */
export async function findTripMemberByPrincipal(
	db: Database,
	input: { readonly tripId: string; readonly principalId: string },
): Promise<TripMember | null> {
	const [member] = await db
		.select()
		.from(tripMembers)
		.where(
			and(
				eq(tripMembers.tripId, input.tripId),
				eq(tripMembers.principalId, input.principalId),
			),
		)
		.limit(1);
	return member ?? null;
}

export interface AddTripMemberInput {
	readonly id: string;
	readonly tripId: string;
	readonly principalId: string;
	readonly displayName: string;
	readonly isHost: boolean;
	readonly joinedAt: Date;
}

/** Inserts one membership; the unique (trip, principal) index guards races. */
export async function addTripMember(
	db: Database,
	input: AddTripMemberInput,
): Promise<void> {
	await db.insert(tripMembers).values({
		id: input.id,
		tripId: input.tripId,
		principalId: input.principalId,
		displayName: input.displayName,
		isHost: input.isHost,
		joinedAt: input.joinedAt,
	});
}

/**
 * Reverses a soft removal for the same membership row. Returns false when the
 * row was already active or no longer exists, so the caller can re-read it.
 */
export async function reactivateTripMember(
	db: Database,
	input: { readonly memberId: string; readonly displayName: string },
): Promise<boolean> {
	const rows = await db
		.update(tripMembers)
		.set({ displayName: input.displayName, removedAt: null })
		.where(
			and(eq(tripMembers.id, input.memberId), isNotNull(tripMembers.removedAt)),
		)
		.returning({ id: tripMembers.id });
	return rows.length > 0;
}

/** Replaces a trip's join code, resets expiry, and clears failure state. */
export async function updateTripJoinCode(
	db: Database,
	input: {
		readonly tripId: string;
		readonly joinCode: string;
		readonly expiresAt: Date;
	},
): Promise<boolean> {
	const rows = await db
		.update(trips)
		.set({
			joinCode: input.joinCode,
			joinCodeExpiresAt: input.expiresAt,
			joinCodeFailedAttempts: 0,
			joinCodeLockedUntil: null,
		})
		.where(eq(trips.id, input.tripId))
		.returning({ id: trips.id });
	return rows.length > 0;
}

/** Host-only claim moderation policy update (ADR-0012). */
export async function updateTripClaimModerationMode(
	db: Database,
	input: {
		readonly tripId: string;
		readonly mode: Trip["claimModerationMode"];
	},
): Promise<Trip | null> {
	const [trip] = await db
		.update(trips)
		.set({ claimModerationMode: input.mode })
		.where(eq(trips.id, input.tripId))
		.returning();
	return trip ?? null;
}

/**
 * Lists every membership row for a trip, including removed members. Financial
 * history and balance mapping must not silently drop a removed participant;
 * callers that need current access must filter `removedAt` or use
 * `findTripAccess`.
 */
export async function listTripMembers(
	db: Database,
	tripId: string,
): Promise<TripMember[]> {
	return db
		.select()
		.from(tripMembers)
		.where(eq(tripMembers.tripId, tripId))
		.orderBy(asc(tripMembers.joinedAt), asc(tripMembers.id));
}

/** Renames an active, non-merged member; returns null when no row matched. */
export async function renameTripMember(
	db: Database,
	input: {
		readonly tripId: string;
		readonly memberId: string;
		readonly displayName: string;
	},
): Promise<TripMember | null> {
	const [row] = await db
		.update(tripMembers)
		.set({ displayName: input.displayName })
		.where(
			and(
				eq(tripMembers.id, input.memberId),
				eq(tripMembers.tripId, input.tripId),
				isNull(tripMembers.removedAt),
				isNull(tripMembers.mergedIntoMemberId),
			),
		)
		.returning();
	return row ?? null;
}

/**
 * Lists active member ids for authorization checks that must not include a
 * removed member (for example adding a payment share or a moderator target).
 */
export async function listActiveTripMemberIds(
	db: Database,
	tripId: string,
): Promise<string[]> {
	const rows = await db
		.select({ id: tripMembers.id })
		.from(tripMembers)
		.where(and(eq(tripMembers.tripId, tripId), isNull(tripMembers.removedAt)));
	return rows.map((row) => row.id);
}

/**
 * Lists one membership per trip in which a principal participated, including
 * removed memberships and memberships held by guest principals that were merged
 * into this account. When the account and a merged guest both have a row in the
 * same trip (an unresolved merge conflict), the account's own membership wins.
 *
 * Removed guest rows are never rewritten by the merge, so following
 * `principal_merges` here is what keeps that history visible. The returned
 * membership can therefore still carry a guest principal id; use
 * `listTripMemberPrincipals` when a balance key is needed. Authorization must
 * use `findTripAccess`, which excludes removed rows.
 */
export async function listTripsForPrincipal(
	db: Database,
	principalId: string,
): Promise<PrincipalTripMembership[]> {
	const mergedGuests = await db
		.select({ guestPrincipalId: principalMerges.guestPrincipalId })
		.from(principalMerges)
		.where(eq(principalMerges.accountPrincipalId, principalId));

	const principalIds = uniqueSortedIds([
		principalId,
		...mergedGuests.map((row) => row.guestPrincipalId),
	]);

	const memberships: PrincipalTripMembership[] = [];
	for (const principalChunk of chunkValues(principalIds)) {
		const rows = await db
			.select({ trip: trips, member: tripMembers })
			.from(tripMembers)
			.innerJoin(trips, eq(trips.id, tripMembers.tripId))
			.where(inArray(tripMembers.principalId, principalChunk));
		memberships.push(...rows);
	}

	const preferredByTrip = new Map<string, PrincipalTripMembership>();
	for (const membership of memberships) {
		const current = preferredByTrip.get(membership.trip.id);
		if (
			current === undefined ||
			isPreferredMembership(membership, current, principalId)
		) {
			preferredByTrip.set(membership.trip.id, membership);
		}
	}

	return [...preferredByTrip.values()].sort(compareMemberships);
}

/**
 * Prefers the requested account's own row over a merged guest row. This matters
 * when an account was removed from a trip and an unresolved guest membership
 * still exists: showing the account row keeps the trip list consistent with
 * authorization, while the guest row remains available through `listTripMembers`.
 */
function isPreferredMembership(
	candidate: PrincipalTripMembership,
	current: PrincipalTripMembership,
	principalId: string,
): boolean {
	const candidateIsAccount = candidate.member.principalId === principalId;
	const currentIsAccount = current.member.principalId === principalId;
	if (candidateIsAccount !== currentIsAccount) {
		return candidateIsAccount;
	}

	const candidateIsActive = candidate.member.removedAt === null;
	const currentIsActive = current.member.removedAt === null;
	if (candidateIsActive !== currentIsActive) {
		return candidateIsActive;
	}

	const joinedDelta =
		candidate.member.joinedAt.getTime() - current.member.joinedAt.getTime();
	if (joinedDelta !== 0) {
		return joinedDelta < 0;
	}

	return compareIds(candidate.member.id, current.member.id) < 0;
}

function compareMemberships(
	left: PrincipalTripMembership,
	right: PrincipalTripMembership,
): number {
	return (
		left.trip.createdAt.getTime() - right.trip.createdAt.getTime() ||
		compareIds(left.trip.id, right.trip.id) ||
		compareIds(left.member.id, right.member.id)
	);
}

/**
 * Resolves membership rows to the principal that owns them for balance
 * purposes. A guest principal merged into an account resolves to the account;
 * an unresolved conflict row marked with `merged_into_member_id` resolves to
 * the target member's principal. Removed memberships are included so financial
 * history is not dropped.
 *
 * A null `principal_id` is a pre-migration invariant violation, and multiple
 * merge targets or an inconsistent conflict target are data corruption. All
 * three fail closed instead of silently omitting or double-keying a participant.
 *
 * @throws Error when a membership cannot be resolved to exactly one principal.
 */
export async function listTripMemberPrincipals(
	db: Database,
	tripIds: readonly string[],
): Promise<TripMemberPrincipal[]> {
	const uniqueTripIds = uniqueSortedIds(tripIds);
	if (uniqueTripIds.length === 0) {
		return [];
	}

	// Chunks are sorted, and every row for one trip is in one chunk, so the
	// concatenated order remains tripId/joinedAt/id even though it spans queries.
	const rows: TripMemberPrincipalRow[] = [];
	for (const tripChunk of chunkValues(uniqueTripIds)) {
		const chunkRows = await db
			.select({
				tripId: tripMembers.tripId,
				memberId: tripMembers.id,
				principalId: tripMembers.principalId,
				mergedIntoMemberId: tripMembers.mergedIntoMemberId,
			})
			.from(tripMembers)
			.where(inArray(tripMembers.tripId, tripChunk))
			.orderBy(
				asc(tripMembers.tripId),
				asc(tripMembers.joinedAt),
				asc(tripMembers.id),
			);
		rows.push(...chunkRows);
	}

	const rowsById = new Map(rows.map((row) => [row.memberId, row]));
	const principalIds = rows
		.map((row) => row.principalId)
		.filter((principalId): principalId is string => principalId !== null);
	const mergedPrincipalByGuest = await loadPrincipalMergeMap(db, principalIds);

	return rows.map((row) => {
		if (row.principalId === null) {
			throw new Error(`Trip member ${row.memberId} has no principal id`);
		}

		const mergedPrincipal = mergedPrincipalByGuest.get(row.principalId);
		let effectivePrincipalId = mergedPrincipal ?? row.principalId;

		if (row.mergedIntoMemberId !== null) {
			const target = rowsById.get(row.mergedIntoMemberId);
			if (target === undefined) {
				throw new Error(
					`Trip member ${row.memberId} merges into unknown member ${row.mergedIntoMemberId}`,
				);
			}
			if (target.principalId === null) {
				throw new Error(`Trip member ${target.memberId} has no principal id`);
			}

			const targetPrincipalId =
				mergedPrincipalByGuest.get(target.principalId) ?? target.principalId;
			if (
				mergedPrincipal !== undefined &&
				mergedPrincipal !== targetPrincipalId
			) {
				throw new Error(
					`Trip member ${row.memberId} has inconsistent merge targets`,
				);
			}
			effectivePrincipalId = targetPrincipalId;
		}

		return {
			tripId: row.tripId,
			memberId: row.memberId,
			principalId: effectivePrincipalId,
		};
	});
}

/**
 * Builds the guest → account redirect used by balances. A guest principal with
 * more than one merge target cannot be resolved deterministically, so fail
 * closed rather than pick an arbitrary account.
 */
async function loadPrincipalMergeMap(
	db: Database,
	principalIds: readonly string[],
): Promise<Map<string, string>> {
	const mergedByGuest = new Map<string, string>();

	for (const principalChunk of chunkValues(uniqueSortedIds(principalIds))) {
		const rows = await db
			.select({
				guestPrincipalId: principalMerges.guestPrincipalId,
				accountPrincipalId: principalMerges.accountPrincipalId,
			})
			.from(principalMerges)
			.where(inArray(principalMerges.guestPrincipalId, principalChunk));

		for (const row of rows) {
			const existing = mergedByGuest.get(row.guestPrincipalId);
			if (existing !== undefined && existing !== row.accountPrincipalId) {
				throw new Error(
					`Principal ${row.guestPrincipalId} has multiple merge targets`,
				);
			}
			mergedByGuest.set(row.guestPrincipalId, row.accountPrincipalId);
		}
	}

	return mergedByGuest;
}
