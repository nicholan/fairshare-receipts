import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type { Trip, TripMember } from "../schema";
import { tripMembers, trips } from "../schema";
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

/**
 * Lists every trip in which a principal has a membership, including removed
 * memberships so cross-trip balance history stays complete. Authorization must
 * use `findTripAccess`, which excludes removed rows.
 */
export async function listTripsForPrincipal(
	db: Database,
	principalId: string,
): Promise<PrincipalTripMembership[]> {
	return db
		.select({ trip: trips, member: tripMembers })
		.from(tripMembers)
		.innerJoin(trips, eq(trips.id, tripMembers.tripId))
		.where(eq(tripMembers.principalId, principalId))
		.orderBy(asc(trips.createdAt), asc(trips.id), asc(tripMembers.id));
}

/**
 * Resolves per-trip member ids to stable principal ids for the requested trips.
 *
 * A null `principal_id` is a pre-migration invariant violation; fail closed
 * instead of silently omitting a participant from a balance.
 *
 * @throws Error when a membership row has no principal id.
 */
export async function listTripMemberPrincipals(
	db: Database,
	tripIds: readonly string[],
): Promise<TripMemberPrincipal[]> {
	if (tripIds.length === 0) {
		return [];
	}

	const rows = await db
		.select({
			tripId: tripMembers.tripId,
			memberId: tripMembers.id,
			principalId: tripMembers.principalId,
		})
		.from(tripMembers)
		.where(inArray(tripMembers.tripId, [...tripIds]))
		.orderBy(
			asc(tripMembers.tripId),
			asc(tripMembers.joinedAt),
			asc(tripMembers.id),
		);

	return rows.map((row) => {
		if (row.principalId === null) {
			throw new Error(`Trip member ${row.memberId} has no principal id`);
		}
		return {
			tripId: row.tripId,
			memberId: row.memberId,
			principalId: row.principalId,
		};
	});
}
