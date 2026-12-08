import {
	attachIdentity,
	createAccountPrincipal,
	createGuestPrincipal,
	type Database,
	findIdentity,
	getAccount,
	isSupabaseSessionRemotelyRevoked,
	type MergeGuestResult,
	mergeGuestIntoAccount,
	type Principal,
	revokePrincipalSessions,
	revokeSession,
	type Session,
	syncAccountContact,
	upgradeGuestToAccount,
} from "@fairshare/db";

import { ApiError } from "../http/errors";
import { SupabaseTokenError, type SupabaseTokenVerifier } from "./jwt";
import {
	issueSession,
	type SessionCredentials,
	type SessionPolicy,
} from "./session";

const SUPABASE_PROVIDER = "supabase";

export interface CurrentLocalSession {
	readonly principal: Principal;
	readonly session: Session;
}

export interface ExchangeInput {
	readonly accessToken: string;
	readonly verifier: SupabaseTokenVerifier;
	/** The local session the client already holds, used for guest merge. */
	readonly currentSession: CurrentLocalSession | null;
	readonly now: Date;
	readonly policy: SessionPolicy;
}

export interface ExchangeResult extends SessionCredentials {
	readonly principal: Principal;
	readonly merge: MergeGuestResult | null;
}

/**
 * Verifies a Supabase access token once and maps it to a local principal and
 * local session (ADR-0008). This is the only endpoint that accepts a Supabase
 * token; domain endpoints use the returned local session.
 */
export async function exchangeSupabaseToken(
	db: Database,
	input: ExchangeInput,
): Promise<ExchangeResult> {
	let claims: Awaited<ReturnType<SupabaseTokenVerifier>>;
	try {
		claims = await input.verifier(input.accessToken);
	} catch (error) {
		if (error instanceof SupabaseTokenError) {
			throw new ApiError(
				401,
				"unauthorized",
				"Access token is invalid or expired",
				{ cause: error },
			);
		}
		throw error;
	}

	const principal = await resolvePrincipal(db, {
		subject: claims.subject,
		isAnonymous: claims.isAnonymous,
		email: claims.email,
		now: input.now,
	});
	if (
		await isSupabaseSessionRemotelyRevoked(db, {
			principalId: principal.id,
			supabaseSessionId: claims.sessionId,
		})
	) {
		throw new ApiError(
			401,
			"unauthorized",
			"This session was signed out from another device",
		);
	}

	await syncVerifiedEmail(db, {
		principal,
		subject: claims.subject,
		email: claims.email,
		emailVerified: claims.emailVerified,
		now: input.now,
	});

	const merge = await absorbGuestSession(db, {
		currentSession: input.currentSession,
		principal,
		now: input.now,
	});

	const issued = await issueSession(db, {
		principalId: principal.id,
		supabaseSessionId: claims.sessionId,
		now: input.now,
		policy: input.policy,
	});

	// Signing in as another principal, or upgrading a guest to an account,
	// rotates the local session. Only revoke the previous credential when
	// issuance created a different row: when the Supabase session id matches,
	// `issueSession` rotated that same row and the new token is already current.
	if (
		input.currentSession !== null &&
		merge === null &&
		input.currentSession.session.id !== issued.session.id &&
		(input.currentSession.principal.id !== principal.id ||
			input.currentSession.principal.kind !== principal.kind)
	) {
		await revokeSession(db, {
			sessionId: input.currentSession.session.id,
			revokedAt: input.now,
		});
	}

	return {
		principal,
		session: issued.session,
		token: issued.token,
		merge,
	};
}

async function resolvePrincipal(
	db: Database,
	input: {
		readonly subject: string;
		readonly isAnonymous: boolean;
		readonly email: string | null;
		readonly now: Date;
	},
): Promise<Principal> {
	const existing = await findIdentity(db, SUPABASE_PROVIDER, input.subject);
	if (existing !== null) {
		assertIdentityUsable(
			existing.identity.deletedAt,
			existing.principal.deletedAt,
		);
		let principal = existing.principal;

		// Anonymous-to-account linking keeps the Supabase `sub` (Phase 0), so
		// the same local principal is upgraded in place and keeps memberships.
		if (!input.isAnonymous && principal.kind === "guest") {
			principal = await upgradeGuestToAccount(db, {
				principalId: principal.id,
				email: input.email,
				now: input.now,
			});
		}
		return principal;
	}

	let principal = input.isAnonymous
		? await createGuestPrincipal(db, {
				id: crypto.randomUUID(),
				now: input.now,
			})
		: await createAccountPrincipal(db, {
				id: crypto.randomUUID(),
				email: input.email,
				now: input.now,
			});

	try {
		await attachIdentity(db, {
			id: crypto.randomUUID(),
			principalId: principal.id,
			provider: SUPABASE_PROVIDER,
			subject: input.subject,
			email: input.email,
			now: input.now,
		});
	} catch (error) {
		// A concurrent exchange for a new subject won the unique (provider,
		// subject) race; use the winner and abandon this orphan principal.
		const winner = await findIdentity(db, SUPABASE_PROVIDER, input.subject);
		if (winner === null) {
			throw error;
		}
		assertIdentityUsable(winner.identity.deletedAt, winner.principal.deletedAt);
		principal = winner.principal;
	}

	return principal;
}

/**
 * Copies a verified email onto the local account. Unverified emails never
 * overwrite an existing address; the local value is display/contact only and is
 * never an authorization input.
 */
async function syncVerifiedEmail(
	db: Database,
	input: {
		readonly principal: Principal;
		readonly subject: string;
		readonly email: string | null;
		readonly emailVerified: boolean;
		readonly now: Date;
	},
): Promise<void> {
	if (input.principal.kind !== "account" || input.email === null) {
		return;
	}
	const account = await getAccount(db, input.principal.id);
	if (account === null || (!input.emailVerified && account.email !== null)) {
		return;
	}
	await syncAccountContact(db, {
		principalId: input.principal.id,
		provider: SUPABASE_PROVIDER,
		subject: input.subject,
		email: input.email,
		emailVerifiedAt: input.emailVerified ? input.now : null,
		now: input.now,
	});
}

/**
 * Signing in to an account from a guest session moves the guest's memberships
 * where the account has none, records conflicts, and revokes the guest session
 * (ADR-0007). Never merges silently: the caller receives the result to surface.
 */
async function absorbGuestSession(
	db: Database,
	input: {
		readonly currentSession: CurrentLocalSession | null;
		readonly principal: Principal;
		readonly now: Date;
	},
): Promise<MergeGuestResult | null> {
	const current = input.currentSession;
	if (
		current === null ||
		current.principal.kind !== "guest" ||
		input.principal.kind !== "account" ||
		current.principal.id === input.principal.id
	) {
		return null;
	}

	const merge = await mergeGuestIntoAccount(db, {
		guestPrincipalId: current.principal.id,
		accountPrincipalId: input.principal.id,
		now: input.now,
	});
	await revokePrincipalSessions(db, {
		principalId: current.principal.id,
		revokedAt: input.now,
	});
	return merge;
}

function assertIdentityUsable(
	identityDeletedAt: Date | null,
	principalDeletedAt: Date | null,
): void {
	if (identityDeletedAt !== null || principalDeletedAt !== null) {
		throw new ApiError(403, "forbidden", "This account has been deleted");
	}
}
