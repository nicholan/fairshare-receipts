import {
	and,
	count,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lte,
	ne,
	or,
} from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type * as schema from "../schema";
import {
	type Account,
	type AuthIdentity,
	accounts,
	authIdentities,
	type Principal,
	principalMerges,
	principals,
	quickSplits,
	type Session,
	sessions,
	tripMembers,
} from "../schema";

export type Database = DrizzleD1Database<typeof schema>;

export interface IdentityWithPrincipal {
	readonly identity: AuthIdentity;
	readonly principal: Principal;
}

export interface SessionWithPrincipal {
	readonly session: Session;
	readonly principal: Principal;
}

export interface CreateSessionInput {
	readonly id: string;
	readonly principalId: string;
	readonly tokenHash: string;
	readonly supabaseSessionId?: string | null;
	readonly createdAt: Date;
	readonly lastSeenAt: Date;
	readonly expiresAt: Date;
	readonly absoluteExpiresAt: Date;
}

export interface MergeGuestResult {
	readonly movedMemberIds: readonly string[];
	readonly conflictMemberIds: readonly string[];
}

export async function getPrincipal(
	db: Database,
	principalId: string,
): Promise<Principal | null> {
	const [principal] = await db
		.select()
		.from(principals)
		.where(eq(principals.id, principalId))
		.limit(1);
	return principal ?? null;
}

export async function getAccount(
	db: Database,
	principalId: string,
): Promise<Account | null> {
	const [account] = await db
		.select()
		.from(accounts)
		.where(eq(accounts.principalId, principalId))
		.limit(1);
	return account ?? null;
}

/** Returns tombstoned identities too; callers must reject deleted rows. */
export async function findIdentity(
	db: Database,
	provider: string,
	subject: string,
): Promise<IdentityWithPrincipal | null> {
	const [row] = await db
		.select({ identity: authIdentities, principal: principals })
		.from(authIdentities)
		.innerJoin(principals, eq(principals.id, authIdentities.principalId))
		.where(
			and(
				eq(authIdentities.provider, provider),
				eq(authIdentities.subject, subject),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function createGuestPrincipal(
	db: Database,
	input: { readonly id: string; readonly now: Date },
): Promise<Principal> {
	const [principal] = await db
		.insert(principals)
		.values({ id: input.id, kind: "guest", createdAt: input.now })
		.returning();
	if (principal === undefined) {
		throw new Error("Failed to create guest principal");
	}
	return principal;
}

export async function createAccountPrincipal(
	db: Database,
	input: {
		readonly id: string;
		readonly email?: string | null;
		readonly now: Date;
	},
): Promise<Principal> {
	await db.batch([
		db.insert(principals).values({
			id: input.id,
			kind: "account",
			createdAt: input.now,
		}),
		db.insert(accounts).values({
			principalId: input.id,
			email: input.email ?? null,
			createdAt: input.now,
			updatedAt: input.now,
		}),
	]);
	const principal = await getPrincipal(db, input.id);
	if (principal === undefined || principal === null) {
		throw new Error("Failed to create account principal");
	}
	return principal;
}

export async function upgradeGuestToAccount(
	db: Database,
	input: {
		readonly principalId: string;
		readonly email?: string | null;
		readonly now: Date;
	},
): Promise<Principal> {
	const existing = await getPrincipal(db, input.principalId);
	if (existing === null) {
		throw new Error(`Unknown principal: ${input.principalId}`);
	}
	if (existing.deletedAt !== null) {
		throw new Error(`Principal is deleted: ${input.principalId}`);
	}
	if (existing.kind === "account") {
		return existing;
	}

	await db.batch([
		db
			.update(principals)
			.set({ kind: "account" })
			.where(
				and(eq(principals.id, input.principalId), eq(principals.kind, "guest")),
			),
		db
			.insert(accounts)
			.values({
				principalId: input.principalId,
				email: input.email ?? null,
				createdAt: input.now,
				updatedAt: input.now,
			})
			.onConflictDoNothing(),
	]);

	const upgraded = await getPrincipal(db, input.principalId);
	if (upgraded === null || upgraded.kind !== "account") {
		throw new Error(`Failed to upgrade principal: ${input.principalId}`);
	}
	return upgraded;
}

/**
 * Keeps the local account and identity email in step with the credential
 * provider. `emailVerifiedAt` is null when the provider did not assert
 * verification; callers decide whether an unverified address may be stored.
 */
export async function syncAccountContact(
	db: Database,
	input: {
		readonly principalId: string;
		readonly provider: string;
		readonly subject: string;
		readonly email: string;
		readonly emailVerifiedAt: Date | null;
		readonly now: Date;
	},
): Promise<void> {
	await db.batch([
		db
			.update(accounts)
			.set({
				email: input.email,
				emailVerifiedAt: input.emailVerifiedAt,
				updatedAt: input.now,
			})
			.where(eq(accounts.principalId, input.principalId)),
		db
			.update(authIdentities)
			.set({ email: input.email })
			.where(
				and(
					eq(authIdentities.provider, input.provider),
					eq(authIdentities.subject, input.subject),
				),
			),
	]);
}

export async function attachIdentity(
	db: Database,
	input: {
		readonly id: string;
		readonly principalId: string;
		readonly provider: string;
		readonly subject: string;
		readonly email?: string | null;
		readonly now: Date;
	},
): Promise<AuthIdentity> {
	const [identity] = await db
		.insert(authIdentities)
		.values({
			id: input.id,
			principalId: input.principalId,
			provider: input.provider,
			subject: input.subject,
			email: input.email ?? null,
			createdAt: input.now,
		})
		.returning();
	if (identity === undefined) {
		throw new Error("Failed to link identity");
	}
	return identity;
}

export async function markIdentityDeleted(
	db: Database,
	input: {
		readonly provider: string;
		readonly subject: string;
		readonly deletedAt: Date;
	},
): Promise<boolean> {
	const deleted = await db
		.update(authIdentities)
		.set({ deletedAt: input.deletedAt })
		.where(
			and(
				eq(authIdentities.provider, input.provider),
				eq(authIdentities.subject, input.subject),
				isNull(authIdentities.deletedAt),
			),
		)
		.returning({ id: authIdentities.id });
	return deleted.length > 0;
}

/**
 * Creates a session, or rotates the token and expiry of the existing session
 * for the same Supabase session id. A revoked or absolutely expired row is
 * replaced with a fresh session instead of being rotated into a dead token.
 */
export async function upsertSession(
	db: Database,
	input: CreateSessionInput,
): Promise<Session> {
	const supabaseSessionId = input.supabaseSessionId ?? null;

	if (supabaseSessionId !== null) {
		const [existing] = await db
			.select()
			.from(sessions)
			.where(
				and(
					eq(sessions.principalId, input.principalId),
					eq(sessions.supabaseSessionId, supabaseSessionId),
				),
			)
			.limit(1);

		if (existing !== undefined) {
			const unusable =
				existing.revokedAt !== null ||
				existing.absoluteExpiresAt.getTime() <= input.createdAt.getTime();
			if (unusable) {
				// Free the unique (principal, supabase_session_id) slot so the
				// caller gets a genuinely fresh session after re-authentication.
				await db.delete(sessions).where(eq(sessions.id, existing.id));
			} else {
				// Rotation never extends the hard lifetime cap, even if the caller
				// passes a longer idle expiry.
				const expiresAt = new Date(
					Math.min(
						input.expiresAt.getTime(),
						existing.absoluteExpiresAt.getTime(),
					),
				);
				const [rotated] = await db
					.update(sessions)
					.set({
						tokenHash: input.tokenHash,
						lastSeenAt: input.lastSeenAt,
						expiresAt,
					})
					.where(eq(sessions.id, existing.id))
					.returning();
				if (rotated === undefined) {
					throw new Error("Failed to rotate session");
				}
				return rotated;
			}
		}
	}

	const [created] = await db
		.insert(sessions)
		.values({
			id: input.id,
			principalId: input.principalId,
			tokenHash: input.tokenHash,
			supabaseSessionId,
			createdAt: input.createdAt,
			lastSeenAt: input.lastSeenAt,
			expiresAt: input.expiresAt,
			absoluteExpiresAt: input.absoluteExpiresAt,
		})
		.returning();
	if (created === undefined) {
		throw new Error("Failed to create session");
	}
	return created;
}

/** Returns revoked or expired sessions too; callers must check status. */
export async function findSessionByTokenHash(
	db: Database,
	tokenHash: string,
): Promise<SessionWithPrincipal | null> {
	const [row] = await db
		.select({ session: sessions, principal: principals })
		.from(sessions)
		.innerJoin(principals, eq(principals.id, sessions.principalId))
		.where(eq(sessions.tokenHash, tokenHash))
		.limit(1);
	return row ?? null;
}

/**
 * Slides the idle expiry and records activity. Refuses to touch a revoked
 * session so a concurrent logout cannot be undone by an in-flight request.
 */
export async function touchSession(
	db: Database,
	input: {
		readonly sessionId: string;
		readonly lastSeenAt: Date;
		readonly expiresAt: Date;
	},
): Promise<boolean> {
	const updated = await db
		.update(sessions)
		.set({
			lastSeenAt: input.lastSeenAt,
			expiresAt: input.expiresAt,
		})
		.where(and(eq(sessions.id, input.sessionId), isNull(sessions.revokedAt)))
		.returning({ id: sessions.id });
	return updated.length > 0;
}

export async function revokeSession(
	db: Database,
	input: { readonly sessionId: string; readonly revokedAt: Date },
): Promise<boolean> {
	const revoked = await db
		.update(sessions)
		.set({ revokedAt: input.revokedAt })
		.where(and(eq(sessions.id, input.sessionId), isNull(sessions.revokedAt)))
		.returning({ id: sessions.id });
	return revoked.length > 0;
}

export async function revokePrincipalSessions(
	db: Database,
	input: { readonly principalId: string; readonly revokedAt: Date },
): Promise<number> {
	const revoked = await db
		.update(sessions)
		.set({ revokedAt: input.revokedAt })
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				isNull(sessions.revokedAt),
			),
		)
		.returning({ id: sessions.id });
	return revoked.length;
}

/** Active sessions for a principal, newest activity first. */
export async function listActiveSessionsForPrincipal(
	db: Database,
	input: { readonly principalId: string; readonly now: Date },
): Promise<Session[]> {
	return db
		.select()
		.from(sessions)
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				isNull(sessions.revokedAt),
				gt(sessions.expiresAt, input.now),
				gt(sessions.absoluteExpiresAt, input.now),
			),
		)
		.orderBy(desc(sessions.lastSeenAt), desc(sessions.createdAt));
}

/** Revokes one session only when it belongs to the given principal. */
export async function revokeOwnedSession(
	db: Database,
	input: {
		readonly principalId: string;
		readonly sessionId: string;
		readonly revokedAt: Date;
	},
): Promise<boolean> {
	const revoked = await db
		.update(sessions)
		.set({ revokedAt: input.revokedAt, revokedRemotely: true })
		.where(
			and(
				eq(sessions.id, input.sessionId),
				eq(sessions.principalId, input.principalId),
				isNull(sessions.revokedAt),
			),
		)
		.returning({ id: sessions.id });
	return revoked.length > 0;
}

/** True when this Supabase session was explicitly signed out remotely. */
export async function isSupabaseSessionRemotelyRevoked(
	db: Database,
	input: {
		readonly principalId: string;
		readonly supabaseSessionId: string;
	},
): Promise<boolean> {
	const [row] = await db
		.select({ id: sessions.id })
		.from(sessions)
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				eq(sessions.supabaseSessionId, input.supabaseSessionId),
				eq(sessions.revokedRemotely, true),
				isNotNull(sessions.revokedAt),
			),
		)
		.limit(1);
	return row !== undefined;
}

/** Revokes every other active session for a principal. */
export async function revokeOtherSessions(
	db: Database,
	input: {
		readonly principalId: string;
		readonly currentSessionId: string;
		readonly revokedAt: Date;
	},
): Promise<string[]> {
	const revoked = await db
		.update(sessions)
		.set({ revokedAt: input.revokedAt, revokedRemotely: true })
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				ne(sessions.id, input.currentSessionId),
				isNull(sessions.revokedAt),
			),
		)
		.returning({ id: sessions.id });
	return revoked.map((row) => row.id);
}

export async function countActiveSessions(
	db: Database,
	input: { readonly principalId: string; readonly now: Date },
): Promise<number> {
	const [row] = await db
		.select({ value: count() })
		.from(sessions)
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				isNull(sessions.revokedAt),
				gt(sessions.expiresAt, input.now),
				gt(sessions.absoluteExpiresAt, input.now),
			),
		);
	return row?.value ?? 0;
}

/** Bounds how many session rows one prune call examines. */
const SESSION_PRUNE_SCAN_LIMIT = 100;

/**
 * Revokes active sessions beyond the newest `keep` for a principal (ADR-0007's
 * per-principal device cap). Ordering is deterministic: most recently seen
 * first, then newest, then id. The most recent session always survives.
 */
export async function revokeSessionsBeyondLimit(
	db: Database,
	input: {
		readonly principalId: string;
		readonly keep: number;
		readonly now: Date;
		/** Session just issued by the caller; always kept when present. */
		readonly protectedSessionId?: string;
	},
): Promise<string[]> {
	if (!Number.isInteger(input.keep) || input.keep < 1) {
		throw new Error("keep must be a positive integer");
	}

	const active = await db
		.select({ id: sessions.id })
		.from(sessions)
		.where(
			and(
				eq(sessions.principalId, input.principalId),
				isNull(sessions.revokedAt),
				gt(sessions.expiresAt, input.now),
				gt(sessions.absoluteExpiresAt, input.now),
			),
		)
		.orderBy(
			desc(sessions.lastSeenAt),
			desc(sessions.createdAt),
			desc(sessions.id),
		)
		.limit(SESSION_PRUNE_SCAN_LIMIT);

	const orderedIds = active.map((row) => row.id);
	if (input.protectedSessionId !== undefined) {
		const protectedIndex = orderedIds.indexOf(input.protectedSessionId);
		if (protectedIndex > 0) {
			const [protectedId] = orderedIds.splice(protectedIndex, 1);
			if (protectedId !== undefined) {
				orderedIds.unshift(protectedId);
			}
		}
	}

	const excessIds = orderedIds.slice(input.keep);
	if (excessIds.length === 0) {
		return [];
	}

	const revoked = await db
		.update(sessions)
		.set({ revokedAt: input.now })
		.where(and(inArray(sessions.id, excessIds), isNull(sessions.revokedAt)))
		.returning({ id: sessions.id });
	return revoked.map((row) => row.id);
}

/**
 * Deletes sessions whose idle or absolute expiry is at or before `cutoff`,
 * plus sessions revoked at or before `cutoff`. Returns the deleted session ids.
 */
export async function deleteExpiredSessions(
	db: Database,
	cutoff: Date,
): Promise<string[]> {
	const deleted = await db
		.delete(sessions)
		.where(
			or(
				lte(sessions.expiresAt, cutoff),
				lte(sessions.absoluteExpiresAt, cutoff),
				and(
					isNotNull(sessions.revokedAt),
					lte(sessions.revokedAt, cutoff),
					eq(sessions.revokedRemotely, false),
				),
			),
		)
		.returning({ id: sessions.id });
	return deleted.map((row) => row.id);
}

/**
 * Moves active guest memberships to the account where the account has no
 * membership in that trip. Removed guest rows grant no access and are left
 * untouched so a merge cannot move (or block on) historical memberships.
 * Conflicting memberships stay in place and are marked with the account member
 * they collide with. Removed account rows still count as an existing
 * membership, so a host's removal is not undone by a guest merge. The unique
 * `principal_merges` row makes a retry idempotent; the batch rolls back if the
 * audit insert conflicts.
 */
export async function mergeGuestIntoAccount(
	db: Database,
	input: {
		readonly guestPrincipalId: string;
		readonly accountPrincipalId: string;
		readonly now: Date;
	},
): Promise<MergeGuestResult> {
	const [existingMerge] = await db
		.select({ guestPrincipalId: principalMerges.guestPrincipalId })
		.from(principalMerges)
		.where(
			and(
				eq(principalMerges.guestPrincipalId, input.guestPrincipalId),
				eq(principalMerges.accountPrincipalId, input.accountPrincipalId),
			),
		)
		.limit(1);
	if (existingMerge !== undefined) {
		return { movedMemberIds: [], conflictMemberIds: [] };
	}

	const guestMembers = await db
		.select()
		.from(tripMembers)
		.where(
			and(
				eq(tripMembers.principalId, input.guestPrincipalId),
				isNull(tripMembers.removedAt),
			),
		);
	const accountMembers = await db
		.select()
		.from(tripMembers)
		.where(eq(tripMembers.principalId, input.accountPrincipalId));
	const accountByTrip = new Map(
		accountMembers.map((member) => [member.tripId, member]),
	);

	const moves = guestMembers.filter(
		(member) => !accountByTrip.has(member.tripId),
	);
	const conflicts = guestMembers.filter((member) =>
		accountByTrip.has(member.tripId),
	);

	await db.batch([
		db.insert(principalMerges).values({
			guestPrincipalId: input.guestPrincipalId,
			accountPrincipalId: input.accountPrincipalId,
			createdAt: input.now,
		}),
		db
			.update(quickSplits)
			.set({ ownerPrincipalId: input.accountPrincipalId })
			.where(eq(quickSplits.ownerPrincipalId, input.guestPrincipalId)),
		...moves.map((member) =>
			db
				.update(tripMembers)
				.set({ principalId: input.accountPrincipalId })
				.where(eq(tripMembers.id, member.id)),
		),
		...conflicts.map((member) => {
			const accountMember = accountByTrip.get(member.tripId);
			if (accountMember === undefined) {
				throw new Error(`Missing account membership for trip ${member.tripId}`);
			}
			return db
				.update(tripMembers)
				.set({ mergedIntoMemberId: accountMember.id })
				.where(eq(tripMembers.id, member.id));
		}),
	]);

	return {
		movedMemberIds: moves.map((member) => member.id),
		conflictMemberIds: conflicts.map((member) => member.id),
	};
}

export async function markPrincipalDeleted(
	db: Database,
	input: { readonly principalId: string; readonly deletedAt: Date },
): Promise<boolean> {
	const deleted = await db
		.update(principals)
		.set({ deletedAt: input.deletedAt })
		.where(
			and(eq(principals.id, input.principalId), isNull(principals.deletedAt)),
		)
		.returning({ id: principals.id });
	return deleted.length > 0;
}
