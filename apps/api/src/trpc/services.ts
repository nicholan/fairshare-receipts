import {
	createTripWithHost,
	type Database,
	findTripAccess,
	isUniqueConstraintError,
	listTripMembers,
	listTripsForPrincipal,
	type Trip,
	type TripMember,
} from "@fairshare/db";
import {
	type AuthPrincipal,
	createJoinCode,
	type TripCreateInput,
	type TripDetail,
	type TripGetInput,
	type TripListResponse,
	type TripMemberSummary,
} from "@fairshare/shared";
import type { AppServices, TripService } from "@fairshare/trpc";

/** A join-code collision is retried; a repeated failure is a real error. */
const MAX_JOIN_CODE_ATTEMPTS = 5;

export interface AppServiceOptions {
	readonly db: Database;
	/** The app's injected clock, shared with the auth middleware in tests. */
	readonly now: () => Date;
	readonly createId?: () => string;
	readonly generateJoinCode?: () => string;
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

	const trips: TripService = {
		async create(input: TripCreateInput, caller: AuthPrincipal) {
			const createdAt = now();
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
							joinCodeExpiresAt: null,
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
			const access = await findTripAccess(db, {
				tripId: input.tripId,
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
		},
	};

	return { trips };
}
