import {
	addTripMember,
	createTripWithHost,
	type Database,
	findTripAccess,
	findTripByJoinCode,
	findTripMemberByPrincipal,
	isUniqueConstraintError,
	listTripMembers,
	listTripsForPrincipal,
	reactivateTripMember,
	type Trip,
	type TripMember,
	updateTripJoinCode,
} from "@fairshare/db";
import {
	type AuthPrincipal,
	createJoinCode,
	type TripCreateInput,
	type TripDetail,
	type TripGetInput,
	type TripJoinCodeResponse,
	type TripJoinInput,
	type TripListResponse,
	type TripMemberSummary,
} from "@fairshare/shared";
import type { AppServices, TripService } from "@fairshare/trpc";

import {
	checkRateLimit,
	DEFAULT_JOIN_CODE_RATE_LIMIT,
	DEFAULT_JOIN_IP_RATE_LIMIT,
	type RateLimitConfig,
} from "../http/rate-limit";

/** ADR-0007 / ADR-0011: join codes expire after 30 days. */
export const JOIN_CODE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const MAX_JOIN_CODE_ATTEMPTS = 5;

export interface JoinAttemptContext {
	/** Trusted client IP or another stable identifier; never a raw code. */
	readonly identifier: string;
	readonly pepper?: string;
	/** Test overrides; production uses the defaults in `http/rate-limit.ts`. */
	readonly ipRateLimit?: RateLimitConfig;
	readonly codeRateLimit?: RateLimitConfig;
}

export interface AppServiceOptions {
	readonly db: Database;
	/** The app's injected clock, shared with the auth middleware in tests. */
	readonly now: () => Date;
	readonly createId?: () => string;
	readonly generateJoinCode?: () => string;
	/**
	 * Required for `trip.join`. The production mount always supplies it; a
	 * missing context fails closed rather than bypassing abuse controls.
	 */
	readonly joinAttempt?: JoinAttemptContext;
}

/**
 * Maps persisted rows to the shared JSON DTOs. This is the only layer that
 * knows both Drizzle rows and the transport contract; procedures stay pure
 * (ADR-0009).
 */
export function createAppServices(options: AppServiceOptions): AppServices {
	const { db, now } = options;
	const createId = options.createId ?? (() => crypto.randomUUID());
	const generateJoinCode = options.generateJoinCode ?? createJoinCode;

	function toMemberSummary(member: TripMember): TripMemberSummary {
		return {
			memberId: member.id,
			displayName: member.displayName,
			isHost: member.isHost,
		};
	}

	function toTripDetail(
		trip: Trip,
		viewerMemberId: string,
		members: TripMember[],
	): TripDetail {
		return {
			id: trip.id,
			name: trip.name,
			currency: trip.currency,
			createdAt: trip.createdAt.toISOString(),
			viewerMemberId,
			members: members.map(toMemberSummary),
		};
	}

	function toJoinCodeResponse(trip: Trip): TripJoinCodeResponse {
		return {
			code: trip.joinCode,
			expiresAt: trip.joinCodeExpiresAt?.toISOString() ?? null,
		};
	}

	async function loadTripDetail(
		tripId: string,
		caller: AuthPrincipal,
	): Promise<TripDetail | null> {
		const access = await findTripAccess(db, {
			tripId,
			principalId: caller.id,
		});
		if (access === null) {
			return null;
		}

		const members = await listTripMembers(db, access.trip.id);
		const visible = members.filter(
			(member) =>
				member.removedAt === null && member.mergedIntoMemberId === null,
		);
		// The caller's own active row must be present. Keeping this check
		// defensive avoids returning a detail that cannot identify the viewer.
		if (!visible.some((member) => member.id === access.member.id)) {
			visible.push(access.member);
		}

		return toTripDetail(access.trip, access.member.id, visible);
	}

	const trips: TripService = {
		async create(input: TripCreateInput, caller: AuthPrincipal) {
			const createdAt = now();
			const joinCodeExpiresAt = new Date(
				createdAt.getTime() + JOIN_CODE_TTL_MS,
			);
			const tripId = createId();
			const hostMemberId = createId();
			const hostMember: TripMember = {
				id: hostMemberId,
				tripId,
				principalId: caller.id,
				displayName: input.hostName,
				isHost: true,
				joinedAt: createdAt,
				removedAt: null,
				mergedIntoMemberId: null,
			};

			for (let attempt = 0; attempt < MAX_JOIN_CODE_ATTEMPTS; attempt += 1) {
				const joinCode = generateJoinCode();
				try {
					await createTripWithHost(db, {
						tripId,
						name: input.name,
						currency: input.currency,
						joinCode,
						joinCodeExpiresAt,
						hostMemberId,
						hostPrincipalId: caller.id,
						hostDisplayName: input.hostName,
						now: createdAt,
					});
					return toTripDetail(
						{
							id: tripId,
							name: input.name,
							currency: input.currency,
							joinCode,
							joinCodeExpiresAt,
							joinCodeFailedAttempts: 0,
							joinCodeLockedUntil: null,
							createdAt,
						},
						hostMemberId,
						[hostMember],
					);
				} catch (error) {
					if (
						!isUniqueConstraintError(error) ||
						attempt === MAX_JOIN_CODE_ATTEMPTS - 1
					) {
						throw error;
					}
				}
			}

			// The loop either returns or throws; keep TypeScript convinced and
			// fail closed if the retry bound is ever changed incorrectly.
			throw new Error("Unable to allocate a unique join code");
		},

		async list(caller: AuthPrincipal): Promise<TripListResponse> {
			const memberships = await listTripsForPrincipal(db, caller.id);
			return {
				trips: memberships
					.filter(({ member }) => member.removedAt === null)
					.map(({ trip, member }) => ({
						id: trip.id,
						name: trip.name,
						currency: trip.currency,
						createdAt: trip.createdAt.toISOString(),
						membership: toMemberSummary(member),
					})),
			};
		},

		async get(
			input: TripGetInput,
			caller: AuthPrincipal,
		): Promise<TripDetail | null> {
			return loadTripDetail(input.tripId, caller);
		},

		async join(input: TripJoinInput, caller: AuthPrincipal) {
			const attempt = options.joinAttempt;
			if (attempt === undefined) {
				throw new Error("Join attempt context is missing");
			}

			const attemptNow = now();
			const ipDecision = await checkRateLimit(db, {
				scope: "trip.join.ip",
				identifier: attempt.identifier,
				config: attempt.ipRateLimit ?? DEFAULT_JOIN_IP_RATE_LIMIT,
				now: attemptNow,
				pepper: attempt.pepper,
			});
			if (!ipDecision.allowed) {
				return {
					ok: false as const,
					reason: "rate_limited" as const,
					retryAfterSeconds: ipDecision.retryAfterSeconds,
				};
			}

			const codeDecision = await checkRateLimit(db, {
				scope: "trip.join.code",
				identifier: input.code,
				config: attempt.codeRateLimit ?? DEFAULT_JOIN_CODE_RATE_LIMIT,
				now: attemptNow,
				pepper: attempt.pepper,
			});
			if (!codeDecision.allowed) {
				// Do not reveal that a valid code has been temporarily blocked.
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const trip = await findTripByJoinCode(db, input.code);
			if (trip === null) {
				return { ok: false as const, reason: "invalid_code" as const };
			}
			if (
				trip.joinCodeExpiresAt === null ||
				trip.joinCodeExpiresAt.getTime() <= attemptNow.getTime()
			) {
				return { ok: false as const, reason: "invalid_code" as const };
			}
			if (
				trip.joinCodeLockedUntil !== null &&
				trip.joinCodeLockedUntil.getTime() > attemptNow.getTime()
			) {
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const existing = await findTripMemberByPrincipal(db, {
				tripId: trip.id,
				principalId: caller.id,
			});
			if (existing === null) {
				try {
					await addTripMember(db, {
						id: createId(),
						tripId: trip.id,
						principalId: caller.id,
						displayName: input.displayName,
						isHost: false,
						joinedAt: attemptNow,
					});
				} catch (error) {
					if (!isUniqueConstraintError(error)) {
						throw error;
					}
					// A concurrent join won the unique (trip, principal) race.
					const raced = await findTripMemberByPrincipal(db, {
						tripId: trip.id,
						principalId: caller.id,
					});
					if (raced === null) {
						throw error;
					}
					if (raced.removedAt !== null) {
						await reactivateTripMember(db, {
							memberId: raced.id,
							displayName: input.displayName,
						});
					}
				}
			} else if (existing.removedAt !== null) {
				await reactivateTripMember(db, {
					memberId: existing.id,
					displayName: input.displayName,
				});
			}

			const detail = await loadTripDetail(trip.id, caller);
			if (detail === null) {
				// The trip or membership disappeared between the checks and the
				// write; treat it like an invalid code instead of returning a
				// detail the caller cannot access.
				return { ok: false as const, reason: "invalid_code" as const };
			}
			return { ok: true as const, trip: detail };
		},

		async getJoinCode(input: TripGetInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (!access.member.isHost) {
				return { ok: false as const, reason: "forbidden" as const };
			}
			return {
				ok: true as const,
				joinCode: toJoinCodeResponse(access.trip),
			};
		},

		async rotateJoinCode(input: TripGetInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (!access.member.isHost) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			const rotatedAt = now();
			const expiresAt = new Date(rotatedAt.getTime() + JOIN_CODE_TTL_MS);

			for (let attempt = 0; attempt < MAX_JOIN_CODE_ATTEMPTS; attempt += 1) {
				const joinCode = generateJoinCode();
				try {
					const updated = await updateTripJoinCode(db, {
						tripId: access.trip.id,
						joinCode,
						expiresAt,
					});
					if (!updated) {
						return { ok: false as const, reason: "not_found" as const };
					}
					return {
						ok: true as const,
						joinCode: { code: joinCode, expiresAt: expiresAt.toISOString() },
					};
				} catch (error) {
					if (
						!isUniqueConstraintError(error) ||
						attempt === MAX_JOIN_CODE_ATTEMPTS - 1
					) {
						throw error;
					}
				}
			}

			throw new Error("Unable to allocate a unique join code");
		},
	};

	return { trips };
}
