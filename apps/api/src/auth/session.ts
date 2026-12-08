import {
	type Database,
	findSessionByTokenHash,
	type Principal,
	revokeSessionsBeyondLimit,
	type Session,
	touchSession,
	upsertSession,
} from "@fairshare/db";

import { generateSessionToken, hashSessionToken } from "./tokens";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * ADR-0007 2026-12-02 amendment: 30-day idle window, 90-day absolute lifetime,
 * at most 10 active sessions per principal, activity timestamp written at most
 * once per 24 hours.
 */
export interface SessionPolicy {
	readonly idleMs: number;
	readonly absoluteMs: number;
	readonly touchIntervalMs: number;
	readonly maxSessions: number;
}

export const DEFAULT_SESSION_POLICY: SessionPolicy = {
	idleMs: 30 * DAY_MS,
	absoluteMs: 90 * DAY_MS,
	touchIntervalMs: DAY_MS,
	maxSessions: 10,
};

export interface SessionCredentials {
	readonly session: Session;
	readonly token: string;
}

export interface ResolvedSession {
	readonly principal: Principal;
	readonly session: Session;
}

/**
 * Issues or rotates the local session for a Supabase auth session. The raw
 * token is returned to the caller; only its SHA-256 hash is persisted.
 */
export async function issueSession(
	db: Database,
	input: {
		readonly principalId: string;
		readonly supabaseSessionId: string | null;
		readonly now: Date;
		readonly policy: SessionPolicy;
	},
): Promise<SessionCredentials> {
	const token = generateSessionToken();
	const tokenHash = await hashSessionToken(token);

	const session = await upsertSessionWithRetry(db, {
		id: crypto.randomUUID(),
		principalId: input.principalId,
		tokenHash,
		supabaseSessionId: input.supabaseSessionId,
		createdAt: input.now,
		lastSeenAt: input.now,
		expiresAt: new Date(input.now.getTime() + input.policy.idleMs),
		absoluteExpiresAt: new Date(input.now.getTime() + input.policy.absoluteMs),
	});

	// The new / rotated session has the newest lastSeenAt, but pin its id so a
	// timestamp tie can never prune the credential being returned.
	await revokeSessionsBeyondLimit(db, {
		principalId: input.principalId,
		keep: input.policy.maxSessions,
		now: input.now,
		protectedSessionId: session.id,
	});

	return { session, token };
}

/**
 * Resolves a raw local session token to its principal. Returns null for
 * missing, revoked, deleted, idle-expired, or absolute-expired sessions.
 * Successful use slides the idle window at most once per touch interval.
 */
export async function resolveSession(
	db: Database,
	input: {
		readonly token: string;
		readonly now: Date;
		readonly policy: SessionPolicy;
	},
): Promise<ResolvedSession | null> {
	if (input.token.length < 32 || input.token.length > 256) {
		return null;
	}

	const tokenHash = await hashSessionToken(input.token);
	const found = await findSessionByTokenHash(db, tokenHash);
	if (found === null) {
		return null;
	}
	const { principal, session } = found;

	if (session.revokedAt !== null || principal.deletedAt !== null) {
		return null;
	}
	if (
		session.expiresAt.getTime() <= input.now.getTime() ||
		session.absoluteExpiresAt.getTime() <= input.now.getTime()
	) {
		return null;
	}

	if (
		input.now.getTime() - session.lastSeenAt.getTime() <
		input.policy.touchIntervalMs
	) {
		return { principal, session };
	}

	const expiresAt = new Date(
		Math.min(
			input.now.getTime() + input.policy.idleMs,
			session.absoluteExpiresAt.getTime(),
		),
	);
	const touched = await touchSession(db, {
		sessionId: session.id,
		lastSeenAt: input.now,
		expiresAt,
	});
	if (!touched) {
		return null;
	}

	return {
		principal,
		session: { ...session, lastSeenAt: input.now, expiresAt },
	};
}

function isUniqueConstraintError(error: unknown): boolean {
	return (
		error instanceof Error && /UNIQUE constraint failed/i.test(error.message)
	);
}

/**
 * A concurrent exchange for the same Supabase session can race the read-then-
 * insert in `upsertSession`. The unique index turns the loser into an update,
 * so one retry is enough; anything else is a real failure.
 */
async function upsertSessionWithRetry(
	db: Database,
	input: Parameters<typeof upsertSession>[1],
): Promise<Session> {
	try {
		return await upsertSession(db, input);
	} catch (error) {
		if (!isUniqueConstraintError(error)) {
			throw error;
		}
		return await upsertSession(db, input);
	}
}
