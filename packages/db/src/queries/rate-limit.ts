import { lte, sql } from "drizzle-orm";

import { rateLimits } from "../schema";
import type { Database } from "./identity";

/**
 * Increments a fixed-window counter and returns the new count. The key must
 * already include the window, for example `exchange:<hash>:<windowIndex>`.
 * D1 serializes writes, so the upsert is atomic for the window.
 */
export async function consumeRateLimit(
	db: Database,
	input: { readonly key: string; readonly windowStart: Date },
): Promise<number> {
	const [row] = await db
		.insert(rateLimits)
		.values({
			key: input.key,
			windowStart: input.windowStart,
			count: 1,
		})
		.onConflictDoUpdate({
			target: rateLimits.key,
			set: { count: sql`${rateLimits.count} + 1` },
		})
		.returning({ count: rateLimits.count });

	if (row === undefined) {
		throw new Error("Failed to record rate limit");
	}
	return row.count;
}

/** Deletes counters whose window started at or before `cutoff`. */
export async function deleteRateLimitsBefore(
	db: Database,
	cutoff: Date,
): Promise<number> {
	const deleted = await db
		.delete(rateLimits)
		.where(lte(rateLimits.windowStart, cutoff))
		.returning({ key: rateLimits.key });
	return deleted.length;
}
