import {
	addItemClaim,
	addTripMember,
	checkItemClaimIntegrity,
	createTripWithHost,
	type Database,
	findTripAccess,
	findTripByJoinCode,
	findTripMemberByPrincipal,
	getItemClaim,
	getReceipt,
	getReceiptItem,
	hasTripSettlements,
	isUniqueConstraintError,
	listActiveTripMemberIds,
	listReceiptPaymentShares,
	listTripMemberPrincipals,
	listTripMembers,
	listTripsForPrincipal,
	type Receipt,
	reactivateTripMember,
	removeItemClaim,
	replaceReceiptPaymentShares,
	type Trip,
	type TripMember,
	updateTripClaimModerationMode,
	updateTripJoinCode,
} from "@fairshare/db";
import {
	type AuthPrincipal,
	createJoinCode,
	type ItemClaimModerateInput,
	type ItemClaimSetInput,
	paymentSharesSumToTotal,
	type ReceiptPaymentSharesResponse,
	type ReceiptPaymentSharesSetInput,
	type TripClaimModerationUpdateInput,
	type TripCreateInput,
	type TripDetail,
	type TripGetInput,
	type TripJoinCodeResponse,
	type TripJoinInput,
	type TripListResponse,
	type TripMemberSummary,
	toCents,
} from "@fairshare/shared";
import type {
	AppServices,
	ClaimService,
	ReceiptService,
	TripService,
} from "@fairshare/trpc";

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
			claimModerationMode: trip.claimModerationMode,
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

	function toPaymentSharesResponse(
		receipt: Receipt,
		rows: Awaited<ReturnType<typeof listReceiptPaymentShares>>,
	): ReceiptPaymentSharesResponse {
		return {
			receiptId: receipt.id,
			totalCents: toCents(receipt.totalCents),
			shares: rows.map((row) => ({
				memberId: row.memberId,
				amountCents: toCents(row.amountCents),
			})),
		};
	}

	/**
	 * Resolves whether the caller's active membership is the receipt creator's
	 * effective membership. The creator's principal is followed through
	 * `principal_merges` / `merged_into_member_id`, so a guest→account merge can
	 * retain creator authority. Corrupt or ambiguous merge data fails closed:
	 * hosts keep their unconditional authority, but creator-only authority is
	 * denied (ADR-0012).
	 */
	async function isReceiptCreator(
		receipt: Receipt,
		callerMemberId: string,
		tripId: string,
	): Promise<boolean> {
		if (receipt.createdByMemberId === null) {
			return false;
		}

		try {
			const principals = await listTripMemberPrincipals(db, [tripId]);
			const creator = principals.find(
				(entry) => entry.memberId === receipt.createdByMemberId,
			);
			const caller = principals.find(
				(entry) => entry.memberId === callerMemberId,
			);
			return (
				creator !== undefined &&
				caller !== undefined &&
				creator.principalId === caller.principalId
			);
		} catch {
			return false;
		}
	}

	async function canModerateClaims(
		access: { readonly trip: Trip; readonly member: TripMember },
		receipt: Receipt,
	): Promise<boolean> {
		if (access.member.isHost) {
			return true;
		}
		if (access.trip.claimModerationMode !== "host_and_receipt_creator") {
			return false;
		}
		return isReceiptCreator(receipt, access.member.id, access.trip.id);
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
							claimModerationMode: "host_only",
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

		async updateClaimModeration(
			input: TripClaimModerationUpdateInput,
			caller: AuthPrincipal,
		) {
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

			const trip = await updateTripClaimModerationMode(db, {
				tripId: input.tripId,
				mode: input.mode,
			});
			if (trip === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			return {
				ok: true as const,
				setting: { tripId: trip.id, mode: trip.claimModerationMode },
			};
		},
	};

	const receipts: ReceiptService = {
		async setPaymentShares(
			input: ReceiptPaymentSharesSetInput,
			caller: AuthPrincipal,
		) {
			const receipt = await getReceipt(db, input.receiptId);
			if (receipt === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const access = await findTripAccess(db, {
				tripId: receipt.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const mayEdit =
				access.member.isHost ||
				(await isReceiptCreator(receipt, access.member.id, receipt.tripId));
			if (!mayEdit) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			if (receipt.confirmedAt !== null) {
				return { ok: false as const, reason: "receipt_confirmed" as const };
			}
			if (await hasTripSettlements(db, receipt.tripId)) {
				return { ok: false as const, reason: "settlements_exist" as const };
			}

			const activeMembers = new Set(
				await listActiveTripMemberIds(db, receipt.tripId),
			);
			if (input.shares.some((share) => !activeMembers.has(share.memberId))) {
				return { ok: false as const, reason: "invalid_member" as const };
			}

			if (!paymentSharesSumToTotal(input.shares, toCents(receipt.totalCents))) {
				return { ok: false as const, reason: "amount_mismatch" as const };
			}

			await replaceReceiptPaymentShares(db, {
				receiptId: receipt.id,
				shares: input.shares,
			});
			const rows = await listReceiptPaymentShares(db, receipt.id);
			return {
				ok: true as const,
				paymentShares: toPaymentSharesResponse(receipt, rows),
			};
		},
	};

	const claims: ClaimService = {
		async setOwn(input: ItemClaimSetInput, caller: AuthPrincipal) {
			const itemWithReceipt = await getReceiptItem(db, input.itemId);
			if (itemWithReceipt === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			const { receipt } = itemWithReceipt;

			const access = await findTripAccess(db, {
				tripId: receipt.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			if (await hasTripSettlements(db, receipt.tripId)) {
				return { ok: false as const, reason: "settlements_exist" as const };
			}

			const integrity = await checkItemClaimIntegrity(db, {
				itemId: input.itemId,
				memberIds: [access.member.id],
			});
			if (!integrity.ok) {
				if (integrity.reason === "receipt_not_confirmed") {
					return {
						ok: false as const,
						reason: "receipt_not_confirmed" as const,
					};
				}
				return { ok: false as const, reason: "not_found" as const };
			}

			const existing = await getItemClaim(db, {
				itemId: input.itemId,
				memberId: access.member.id,
			});
			const currentlyClaimed = existing !== null;
			if (input.claimed === currentlyClaimed) {
				return {
					ok: true as const,
					claim: {
						itemId: input.itemId,
						memberId: access.member.id,
						claimed: currentlyClaimed,
					},
				};
			}

			const transitionNow = now();
			if (input.claimed) {
				try {
					await addItemClaim(db, {
						eventId: createId(),
						itemId: input.itemId,
						memberId: access.member.id,
						actorMemberId: access.member.id,
						now: transitionNow,
					});
				} catch (error) {
					if (!isUniqueConstraintError(error)) {
						throw error;
					}
					// A concurrent request already created the active claim and
					// its audit event; this request is idempotent.
				}
			} else {
				await removeItemClaim(db, {
					eventId: createId(),
					itemId: input.itemId,
					memberId: access.member.id,
					actorMemberId: access.member.id,
					now: transitionNow,
					action: "unclaimed",
				});
			}

			return {
				ok: true as const,
				claim: {
					itemId: input.itemId,
					memberId: access.member.id,
					claimed: input.claimed,
				},
			};
		},

		async moderate(input: ItemClaimModerateInput, caller: AuthPrincipal) {
			const itemWithReceipt = await getReceiptItem(db, input.itemId);
			if (itemWithReceipt === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			const { receipt } = itemWithReceipt;

			const access = await findTripAccess(db, {
				tripId: receipt.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			if (!(await canModerateClaims(access, receipt))) {
				return { ok: false as const, reason: "forbidden" as const };
			}
			if (await hasTripSettlements(db, receipt.tripId)) {
				return { ok: false as const, reason: "settlements_exist" as const };
			}

			const integrity = await checkItemClaimIntegrity(db, {
				itemId: input.itemId,
				memberIds: [input.memberId],
			});
			if (!integrity.ok) {
				switch (integrity.reason) {
					case "receipt_not_confirmed":
						return {
							ok: false as const,
							reason: "receipt_not_confirmed" as const,
						};
					case "item_not_found":
						return { ok: false as const, reason: "not_found" as const };
					case "member_not_found":
					case "member_not_in_trip":
						return { ok: false as const, reason: "invalid_member" as const };
				}
			}

			const existing = await getItemClaim(db, {
				itemId: input.itemId,
				memberId: input.memberId,
			});
			if (existing === null) {
				return {
					ok: true as const,
					moderation: {
						itemId: input.itemId,
						memberId: input.memberId,
						removed: false,
					},
				};
			}

			await removeItemClaim(db, {
				eventId: createId(),
				itemId: input.itemId,
				memberId: input.memberId,
				actorMemberId: access.member.id,
				now: now(),
				action: "moderated_removed",
			});
			return {
				ok: true as const,
				moderation: {
					itemId: input.itemId,
					memberId: input.memberId,
					removed: true,
				},
			};
		},
	};

	return { trips, receipts, claims };
}
