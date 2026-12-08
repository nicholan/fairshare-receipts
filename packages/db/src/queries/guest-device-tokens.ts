import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

import type { GuestDeviceToken } from "../schema";
import { guestDeviceTokens } from "../schema";
import type { Database } from "./identity";

/**
 * Creates a one-time device token and invalidates any earlier unused token for
 * the same principal. Only the hash is stored.
 */
export async function createGuestDeviceToken(
	db: Database,
	input: {
		readonly id: string;
		readonly principalId: string;
		readonly tokenHash: string;
		readonly now: Date;
		readonly expiresAt: Date;
	},
): Promise<GuestDeviceToken> {
	const [, rows] = await db.batch([
		db
			.update(guestDeviceTokens)
			.set({ usedAt: input.now })
			.where(
				and(
					eq(guestDeviceTokens.principalId, input.principalId),
					isNull(guestDeviceTokens.usedAt),
				),
			),
		db
			.insert(guestDeviceTokens)
			.values({
				id: input.id,
				principalId: input.principalId,
				tokenHash: input.tokenHash,
				createdAt: input.now,
				expiresAt: input.expiresAt,
			})
			.returning(),
	]);
	const row = rows[0];
	if (row === undefined) {
		throw new Error("Failed to create guest device token");
	}
	return row;
}

/**
 * Atomically consumes a valid unused token. Returns the principal id once;
 * a concurrent or repeated redemption gets null.
 */
export async function consumeGuestDeviceToken(
	db: Database,
	input: { readonly tokenHash: string; readonly now: Date },
): Promise<string | null> {
	const rows = await db
		.update(guestDeviceTokens)
		.set({ usedAt: input.now })
		.where(
			and(
				eq(guestDeviceTokens.tokenHash, input.tokenHash),
				isNull(guestDeviceTokens.usedAt),
				gt(guestDeviceTokens.expiresAt, input.now),
			),
		)
		.returning({ principalId: guestDeviceTokens.principalId });
	return rows[0]?.principalId ?? null;
}

/** Removes consumed and expired guest device tokens during scheduled cleanup. */
export async function deleteExpiredGuestDeviceTokens(
	db: Database,
	now: Date,
): Promise<number> {
	const rows = await db
		.delete(guestDeviceTokens)
		.where(
			or(
				lte(guestDeviceTokens.expiresAt, now),
				isNotNull(guestDeviceTokens.usedAt),
			),
		)
		.returning({ id: guestDeviceTokens.id });
	return rows.length;
}
