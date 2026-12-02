import { and, eq, isNull } from "drizzle-orm";

import type { Trip, TripMember } from "../schema";
import { tripMembers, trips } from "../schema";
import type { Database } from "./identity";

export interface TripAccess {
	readonly trip: Trip;
	readonly member: TripMember;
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
