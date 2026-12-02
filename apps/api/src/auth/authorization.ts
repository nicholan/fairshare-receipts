import { findTripAccess, type TripAccess } from "@fairshare/db";
import { idSchema } from "@fairshare/shared";
import * as v from "valibot";

import { ApiError } from "../http/errors";
import type { AppContext } from "../types";
import { requireAuthContext } from "./middleware";

/**
 * Resource-level authorization. Membership in the specific trip is required for
 * every trip-, receipt-, item-, claim-, and settlement-scoped operation; being
 * authenticated is never sufficient on its own (ADR-0007).
 *
 * A non-member receives `not_found` so trip existence is not disclosed.
 */
export async function requireTripMember(
	c: AppContext,
	tripId: string,
): Promise<TripAccess> {
	const auth = requireAuthContext(c);
	if (!v.is(idSchema, tripId)) {
		throw new ApiError(404, "not_found", "Trip not found");
	}

	const access = await findTripAccess(c.get("db"), {
		tripId,
		principalId: auth.principal.id,
	});
	if (access === null) {
		throw new ApiError(404, "not_found", "Trip not found");
	}
	return access;
}

/** Trip administration is restricted to the host flag on the membership. */
export async function requireTripHost(
	c: AppContext,
	tripId: string,
): Promise<TripAccess> {
	const access = await requireTripMember(c, tripId);
	if (!access.member.isHost) {
		throw new ApiError(403, "forbidden", "Only the trip host may do this");
	}
	return access;
}
