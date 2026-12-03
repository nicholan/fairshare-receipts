import {
	type Database,
	deleteExpiredSessions,
	deleteRateLimitsBefore,
} from "@fairshare/db";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CleanupResult {
	readonly deletedSessions: number;
	readonly deletedRateLimits: number;
}

/**
 * Deletes rows whose security value has already expired. Rate-limit windows
 * are five minutes in the current configuration, so one day of retention is
 * deliberately conservative; session rows are removed as soon as they can no
 * longer authenticate a request.
 */
export async function runCleanup(
	db: Database,
	now: Date,
): Promise<CleanupResult> {
	const deletedSessionIds = await deleteExpiredSessions(db, now);
	const deletedRateLimits = await deleteRateLimitsBefore(
		db,
		new Date(now.getTime() - DAY_MS),
	);

	return {
		deletedSessions: deletedSessionIds.length,
		deletedRateLimits,
	};
}
