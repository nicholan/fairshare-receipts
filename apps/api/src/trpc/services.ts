import {
	addItemClaim,
	addTripMember,
	checkItemClaimIntegrity,
	checkSettlementIntegrity,
	claimReceiptScanForProcessing,
	completeReceiptScan,
	confirmReceiptIfConsistent,
	countTripMembers,
	createMemberInvite,
	createMemberLinkRequest,
	createPlaceholderMember,
	createReceiptFromScanWithItems,
	createReceiptWithItems,
	createSettlement,
	createTripWithHost,
	type Database,
	failReceiptScan,
	findMemberInviteByHash,
	findPendingMemberLinkRequest,
	findTripAccess,
	findTripByJoinCode,
	findTripMemberByPrincipal,
	getItemClaim,
	getMemberLinkRequest,
	getPrincipal,
	getQuickSplitForPrincipal,
	getReceipt,
	getReceiptItem,
	getReceiptScan,
	getSettlement,
	getTripMember,
	insertQuickSplit,
	isUniqueConstraintError,
	linkPlaceholderToPrincipal,
	listActiveTripMemberIds,
	listPendingMemberLinkRequests,
	listQuickSplitsForPrincipal,
	listReceiptItemClaims,
	listReceiptItems,
	listReceiptPaymentShares,
	listReceiptSummariesForTrip,
	listTripMemberKinds,
	listTripMemberPrincipals,
	listTripMembers,
	listTripsForPrincipal,
	markMemberInviteUsed,
	mergeTripMembers,
	type QuickSplit,
	type Receipt,
	type ReceiptScan,
	reactivateTripMember,
	relinkTripMemberPrincipal,
	removeItemClaim,
	renameTripMember,
	replaceReceiptPaymentShares,
	resolveMemberLinkRequest,
	type Trip,
	type TripMember,
	updateReceiptDraft,
	updateTripClaimModerationMode,
	updateTripJoinCode,
	voidSettlement,
} from "@fairshare/db";
import {
	type AuthPrincipal,
	createJoinCode,
	createMemberInviteCode,
	type ItemClaimAssignInput,
	type ItemClaimModerateInput,
	type ItemClaimSetInput,
	MAX_TRIP_MEMBERS,
	MAX_TRIP_RECEIPTS,
	type OcrObservationSet,
	ocrObservationSetSchema,
	parseReceiptObservations,
	paymentSharesSumToTotal,
	type QuickSplitDetail,
	type QuickSplitGetInput,
	type QuickSplitListResponse,
	type QuickSplitPayload,
	type QuickSplitSaveInput,
	type QuickSplitSummary,
	quickSplitPayloadSchema,
	type ReceiptCreateInput,
	type ReceiptDetail,
	type ReceiptGetInput,
	type ReceiptListInput,
	type ReceiptListResponse,
	type ReceiptPaymentSharesResponse,
	type ReceiptPaymentSharesSetInput,
	type ReceiptScanErrorCode,
	type ReceiptScanParseInput,
	type ReceiptScanProcessInput,
	type ReceiptScanProcessResult,
	type ReceiptUpdateInput,
	receiptReviewDraftSchema,
	reconcileReceiptAmounts,
	type SettlementRecordInput,
	type SettlementVoidInput,
	splitReceipt,
	sumCents,
	type TripAddMemberInput,
	type TripClaimModerationUpdateInput,
	type TripCreateInput,
	type TripDetail,
	type TripGetInput,
	type TripJoinCodeResponse,
	type TripJoinInput,
	type TripJoinPreviewInput,
	type TripLinkMemberInput,
	type TripListResponse,
	type TripMemberInviteCreateInput,
	type TripMemberRenameInput,
	type TripMemberSummary,
	type TripRecoveryCandidatesInput,
	type TripResolveMemberLinkRequestInput,
	toCents,
} from "@fairshare/shared";
import type {
	AppServices,
	BalanceService,
	ClaimService,
	ExtractionService,
	QuickSplitService,
	ReceiptScanProcessOutcome,
	ReceiptService,
	SettlementService,
	TripJoinResult,
	TripService,
} from "@fairshare/trpc";
import * as v from "valibot";
import {
	type OcrProvider,
	OcrProviderError,
	type OcrProviderOutput,
} from "../extract/ocr/provider";
import {
	receiptScanObservationsKey,
	receiptScanRawResponseKey,
} from "../extract/scan-storage";
import {
	checkRateLimit,
	DEFAULT_JOIN_CODE_RATE_LIMIT,
	DEFAULT_JOIN_IP_RATE_LIMIT,
	DEFAULT_SCAN_PROCESS_RATE_LIMIT,
	type RateLimitConfig,
} from "../http/rate-limit";
import {
	loadTripBalance,
	loadTripLedger,
	loadTripPeople,
	netForPrincipal,
	toSettlementSummary,
} from "./balance";
/** ADR-0007 / ADR-0011: join codes expire after 30 days. */
export const JOIN_CODE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** ADR-0013: personal invites are single-use and expire after 10 minutes. */
const MEMBER_INVITE_TTL_MS = 10 * 60 * 1000;

/** Only the SHA-256 hash is stored; the raw token is returned to the host once. */
async function hashMemberInviteToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

const MAX_JOIN_CODE_ATTEMPTS = 5;

/** Empty merchant text is stored as null; the schema trims before this runs. */
function normalizeReceiptMerchant(
	merchant: string | null | undefined,
): string | null {
	return merchant === undefined || merchant === null || merchant.length === 0
		? null
		: merchant;
}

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
	/** Private receipt-image bucket. Required for `scan.process` in production. */
	readonly receiptsBucket?: R2Bucket;
	/** OCR provider; tests inject a fake and never call Google. */
	readonly ocrProvider?: OcrProvider;
	/** Overrides the OCR provider-call rate limit in tests. */
	readonly scanProcessRateLimit?: RateLimitConfig;
	/** HMAC pepper for scan rate-limit identifiers. */
	readonly rateLimitPepper?: string;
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
			isPlaceholder: member.placeholder,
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

	async function isScanOwner(
		scan: ReceiptScan,
		callerMemberId: string,
	): Promise<boolean> {
		if (scan.createdByMemberId === callerMemberId) {
			return true;
		}
		try {
			const principals = await listTripMemberPrincipals(db, [scan.tripId]);
			const creator = principals.find(
				(entry) => entry.memberId === scan.createdByMemberId,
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

	async function toReceiptDetail(
		receipt: Receipt,
		access: { readonly trip: Trip; readonly member: TripMember },
	): Promise<ReceiptDetail> {
		const items = await listReceiptItems(db, receipt.id);
		const claims = await listReceiptItemClaims(db, receipt.id);
		const shares = await listReceiptPaymentShares(db, receipt.id);
		const totalCents = toCents(receipt.totalCents);
		const reconciliation = reconcileReceiptAmounts({
			items: items.map((item) => ({ totalCents: toCents(item.totalCents) })),
			taxCents: toCents(receipt.taxCents),
			tipCents: toCents(receipt.tipCents),
			serviceChargeCents: toCents(receipt.serviceChargeCents),
			discountCents: toCents(receipt.discountCents),
			totalCents,
		});
		const paymentSharesTotalCents = sumCents(
			shares.map((share) => toCents(share.amountCents)),
		);

		const isHost = access.member.isHost;
		const isCreator = isHost
			? false
			: await isReceiptCreator(receipt, access.member.id, receipt.tripId);
		const isConfirmed = receipt.confirmedAt !== null;
		const canEdit = !isConfirmed && (isHost || isCreator);
		const canModerateClaims =
			isConfirmed &&
			(isHost ||
				(isCreator &&
					access.trip.claimModerationMode === "host_and_receipt_creator"));

		return {
			id: receipt.id,
			tripId: receipt.tripId,
			currency: access.trip.currency,
			merchant: receipt.merchant,
			purchasedAt: receipt.purchasedAt,
			createdByMemberId: receipt.createdByMemberId,
			createdAt: receipt.createdAt.toISOString(),
			updatedAt: receipt.updatedAt.toISOString(),
			confirmedAt: receipt.confirmedAt?.toISOString() ?? null,
			viewerMemberId: access.member.id,
			canEdit,
			canModerateClaims,
			items: items.map((item) => ({
				id: item.id,
				description: item.description,
				quantity: item.quantity,
				unitPriceCents: toCents(item.unitPriceCents),
				totalCents: toCents(item.totalCents),
				sortOrder: item.sortOrder,
			})),
			claims: claims.map((claim) => ({
				itemId: claim.itemId,
				memberId: claim.memberId,
				createdAt: claim.createdAt.toISOString(),
			})),
			paymentShares: shares.map((share) => ({
				memberId: share.memberId,
				amountCents: toCents(share.amountCents),
			})),
			taxCents: toCents(receipt.taxCents),
			tipCents: toCents(receipt.tipCents),
			serviceChargeCents: toCents(receipt.serviceChargeCents),
			discountCents: toCents(receipt.discountCents),
			totalCents,
			itemsCents: reconciliation.itemsCents,
			extrasCents: reconciliation.extrasCents,
			computedTotalCents: reconciliation.computedTotalCents,
			discrepancyCents: reconciliation.discrepancyCents,
			reconciles: reconciliation.reconciles,
			paymentSharesTotalCents,
			paymentSharesReconcile: paymentSharesTotalCents === totalCents,
		};
	}

	async function loadReceiptDetail(
		receiptId: string,
		caller: AuthPrincipal,
	): Promise<ReceiptDetail | null> {
		const receipt = await getReceipt(db, receiptId);
		if (receipt === null) {
			return null;
		}
		const access = await findTripAccess(db, {
			tripId: receipt.tripId,
			principalId: caller.id,
		});
		if (access === null) {
			return null;
		}
		return toReceiptDetail(receipt, access);
	}

	async function joinWithMemberInvite(
		input: TripJoinInput & { readonly memberInviteCode: string },
		caller: AuthPrincipal,
		attemptNow: Date,
	): Promise<TripJoinResult> {
		const invite = await findMemberInviteByHash(
			db,
			await hashMemberInviteToken(input.memberInviteCode),
		);
		if (
			invite === null ||
			invite.usedAt !== null ||
			invite.revokedAt !== null ||
			invite.expiresAt.getTime() <= attemptNow.getTime()
		) {
			return { ok: false as const, reason: "invalid_code" as const };
		}

		const member = await getTripMember(db, {
			tripId: invite.tripId,
			memberId: invite.memberId,
		});
		if (
			member === null ||
			member.principalId === null ||
			member.removedAt !== null ||
			member.mergedIntoMemberId !== null
		) {
			return { ok: false as const, reason: "invalid_code" as const };
		}
		const memberPrincipal = await getPrincipal(db, member.principalId);
		if (memberPrincipal === null || memberPrincipal.kind !== "guest") {
			return { ok: false as const, reason: "invalid_code" as const };
		}

		const existing = await findTripMemberByPrincipal(db, {
			tripId: invite.tripId,
			principalId: caller.id,
		});

		if (existing === null) {
			if (member.placeholder) {
				const linked = await linkPlaceholderToPrincipal(db, {
					eventId: createId(),
					tripId: invite.tripId,
					placeholderMemberId: member.id,
					principalId: caller.id,
					placeholderPrincipalId: member.principalId,
					actorMemberId: member.id,
					now: attemptNow,
				});
				if (!linked) {
					return { ok: false as const, reason: "invalid_code" as const };
				}
			} else {
				const linked = await relinkTripMemberPrincipal(db, {
					eventId: createId(),
					tripId: invite.tripId,
					memberId: member.id,
					principalId: caller.id,
					actorMemberId: member.id,
					now: attemptNow,
				});
				if (!linked) {
					return { ok: false as const, reason: "invalid_code" as const };
				}
			}
		} else if (existing.id !== member.id) {
			if (existing.removedAt !== null) {
				await reactivateTripMember(db, {
					memberId: existing.id,
					displayName: input.displayName ?? member.displayName,
				});
			}
			await mergeTripMembers(db, {
				eventId: createId(),
				tripId: invite.tripId,
				sourceMemberId: member.id,
				targetMemberId: existing.id,
				actorMemberId: existing.id,
				kind: member.placeholder ? "invite" : "recovery",
				now: attemptNow,
			});
		}

		if (
			!(await markMemberInviteUsed(db, {
				inviteId: invite.id,
				now: attemptNow,
			}))
		) {
			return { ok: false as const, reason: "invalid_code" as const };
		}

		const detail = await loadTripDetail(invite.tripId, caller);
		if (detail === null) {
			return { ok: false as const, reason: "invalid_code" as const };
		}
		return { ok: true as const, trip: detail };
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
				placeholder: false,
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

			if (input.memberInviteCode !== undefined) {
				return joinWithMemberInvite(
					{ ...input, memberInviteCode: input.memberInviteCode },
					caller,
					attemptNow,
				);
			}
			const joinCode = input.code;
			const joinDisplayName = input.displayName;
			if (joinCode === undefined || joinDisplayName === undefined) {
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const codeDecision = await checkRateLimit(db, {
				scope: "trip.join.code",
				identifier: joinCode,
				config: attempt.codeRateLimit ?? DEFAULT_JOIN_CODE_RATE_LIMIT,
				now: attemptNow,
				pepper: attempt.pepper,
			});
			if (!codeDecision.allowed) {
				// Do not reveal that a valid code has been temporarily blocked.
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const trip = await findTripByJoinCode(db, joinCode);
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
						displayName: joinDisplayName,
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
							displayName: joinDisplayName,
						});
					}
				}
			} else if (existing.removedAt !== null) {
				await reactivateTripMember(db, {
					memberId: existing.id,
					displayName: joinDisplayName,
				});
			}

			if (input.linkMemberId !== undefined) {
				const requester = await findTripMemberByPrincipal(db, {
					tripId: trip.id,
					principalId: caller.id,
				});
				const placeholder = await getTripMember(db, {
					tripId: trip.id,
					memberId: input.linkMemberId,
				});
				if (
					requester === null ||
					placeholder === null ||
					!placeholder.placeholder ||
					placeholder.removedAt !== null ||
					placeholder.mergedIntoMemberId !== null ||
					placeholder.id === requester.id
				) {
					return { ok: false as const, reason: "invalid_code" as const };
				}
				const pending = await findPendingMemberLinkRequest(db, {
					tripId: trip.id,
					placeholderMemberId: placeholder.id,
					requesterMemberId: requester.id,
				});
				if (pending === null) {
					await createMemberLinkRequest(db, {
						id: createId(),
						tripId: trip.id,
						placeholderMemberId: placeholder.id,
						requesterMemberId: requester.id,
						now: now(),
					});
				}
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

		async getJoinPreview(input: TripJoinPreviewInput, _caller: AuthPrincipal) {
			const attempt = options.joinAttempt;
			if (attempt === undefined) {
				throw new Error("Join attempt context is missing");
			}
			const attemptNow = now();
			const ipDecision = await checkRateLimit(db, {
				scope: "trip.joinPreview.ip",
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
				scope: "trip.joinPreview.code",
				identifier: input.code,
				config: attempt.codeRateLimit ?? DEFAULT_JOIN_CODE_RATE_LIMIT,
				now: attemptNow,
				pepper: attempt.pepper,
			});
			if (!codeDecision.allowed) {
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const trip = await findTripByJoinCode(db, input.code);
			if (
				trip === null ||
				trip.joinCodeExpiresAt === null ||
				trip.joinCodeExpiresAt.getTime() <= attemptNow.getTime() ||
				(trip.joinCodeLockedUntil !== null &&
					trip.joinCodeLockedUntil.getTime() > attemptNow.getTime())
			) {
				return { ok: false as const, reason: "invalid_code" as const };
			}

			const members = await listTripMembers(db, trip.id);
			return {
				ok: true as const,
				preview: {
					tripName: trip.name,
					currency: trip.currency,
					placeholders: members
						.filter(
							(member) =>
								member.placeholder &&
								member.removedAt === null &&
								member.mergedIntoMemberId === null,
						)
						.map((member) => ({
							memberId: member.id,
							displayName: member.displayName,
						})),
				},
			};
		},

		async addMember(input: TripAddMemberInput, caller: AuthPrincipal) {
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
			if ((await countTripMembers(db, input.tripId)) >= MAX_TRIP_MEMBERS) {
				return { ok: false as const, reason: "limit_reached" as const };
			}

			const member = await createPlaceholderMember(db, {
				memberId: createId(),
				principalId: createId(),
				tripId: input.tripId,
				displayName: input.displayName,
				now: now(),
			});
			return { ok: true as const, member: toMemberSummary(member) };
		},

		async createMemberInvite(
			input: TripMemberInviteCreateInput,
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

			const member = await getTripMember(db, {
				tripId: input.tripId,
				memberId: input.memberId,
			});
			if (
				member === null ||
				member.isHost ||
				member.principalId === null ||
				member.removedAt !== null ||
				member.mergedIntoMemberId !== null
			) {
				return { ok: false as const, reason: "invalid_member" as const };
			}
			const memberPrincipal = await getPrincipal(db, member.principalId);
			if (memberPrincipal === null || memberPrincipal.kind !== "guest") {
				return { ok: false as const, reason: "invalid_member" as const };
			}

			const token = createMemberInviteCode();
			const createdAt = now();
			const invite = await createMemberInvite(db, {
				id: createId(),
				tripId: input.tripId,
				memberId: member.id,
				codeHash: await hashMemberInviteToken(token),
				createdByMemberId: access.member.id,
				now: createdAt,
				expiresAt: new Date(createdAt.getTime() + MEMBER_INVITE_TTL_MS),
			});
			return {
				ok: true as const,
				invite: {
					code: token,
					expiresAt: invite.expiresAt.toISOString(),
				},
			};
		},

		async listMemberLinkRequests(input: TripGetInput, caller: AuthPrincipal) {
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

			const members = await listTripMembers(db, access.trip.id);
			const memberById = new Map(members.map((member) => [member.id, member]));
			const requests = await listPendingMemberLinkRequests(db, access.trip.id);
			return {
				ok: true as const,
				list: {
					requests: requests.map((request) => {
						const placeholder = memberById.get(request.placeholderMemberId);
						const requester = memberById.get(request.requesterMemberId);
						if (placeholder === undefined || requester === undefined) {
							throw new Error(
								`Member link request ${request.id} references a missing member`,
							);
						}
						return {
							requestId: request.id,
							placeholderMemberId: placeholder.id,
							placeholderDisplayName: placeholder.displayName,
							requesterMemberId: requester.id,
							requesterDisplayName: requester.displayName,
							createdAt: request.createdAt.toISOString(),
						};
					}),
				},
			};
		},

		async listRecoveryCandidates(
			input: TripRecoveryCandidatesInput,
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

			const members = await listTripMembers(db, access.trip.id);
			const kinds = new Map(
				(await listTripMemberKinds(db, access.trip.id)).map((row) => [
					row.memberId,
					row.kind,
				]),
			);
			const eligible = members.filter(
				(member) =>
					member.removedAt === null &&
					member.mergedIntoMemberId === null &&
					!member.placeholder &&
					!member.isHost,
			);
			const toCandidate = (member: TripMember) => ({
				memberId: member.id,
				displayName: member.displayName,
			});
			return {
				ok: true as const,
				candidates: {
					sources: eligible
						.filter((member) => kinds.get(member.id) === "guest")
						.map(toCandidate),
					targets: eligible.map(toCandidate),
				},
			};
		},

		async linkMember(input: TripLinkMemberInput, caller: AuthPrincipal) {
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
			if (input.sourceMemberId === input.targetMemberId) {
				return { ok: false as const, reason: "invalid_member" as const };
			}

			const source = await getTripMember(db, {
				tripId: input.tripId,
				memberId: input.sourceMemberId,
			});
			const target = await getTripMember(db, {
				tripId: input.tripId,
				memberId: input.targetMemberId,
			});
			if (
				source === null ||
				target === null ||
				source.removedAt !== null ||
				target.removedAt !== null ||
				target.placeholder ||
				source.mergedIntoMemberId !== null ||
				target.mergedIntoMemberId !== null
			) {
				return { ok: false as const, reason: "invalid_member" as const };
			}
			if (source.principalId === null) {
				return { ok: false as const, reason: "invalid_member" as const };
			}
			const sourcePrincipal = await getPrincipal(db, source.principalId);
			if (sourcePrincipal === null || sourcePrincipal.kind !== "guest") {
				return { ok: false as const, reason: "invalid_member" as const };
			}

			await mergeTripMembers(db, {
				eventId: createId(),
				tripId: input.tripId,
				sourceMemberId: source.id,
				targetMemberId: target.id,
				actorMemberId: access.member.id,
				kind: "recovery",
				now: now(),
			});
			return {
				ok: true as const,
				link: { sourceMemberId: source.id, targetMemberId: target.id },
			};
		},

		async resolveMemberLinkRequest(
			input: TripResolveMemberLinkRequestInput,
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

			const request = await getMemberLinkRequest(db, {
				tripId: input.tripId,
				requestId: input.requestId,
			});
			if (request === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (request.status !== "pending") {
				return { ok: false as const, reason: "conflict" as const };
			}

			const resolvedAt = now();
			if (!input.approve) {
				await resolveMemberLinkRequest(db, {
					requestId: request.id,
					status: "denied",
					resolvedByMemberId: access.member.id,
					now: resolvedAt,
				});
				return {
					ok: true as const,
					resolution: { requestId: request.id, status: "denied" as const },
				};
			}

			const source = await getTripMember(db, {
				tripId: input.tripId,
				memberId: request.placeholderMemberId,
			});
			const target = await getTripMember(db, {
				tripId: input.tripId,
				memberId: request.requesterMemberId,
			});
			if (
				source === null ||
				target === null ||
				!source.placeholder ||
				source.removedAt !== null ||
				source.mergedIntoMemberId !== null ||
				target.placeholder ||
				target.removedAt !== null ||
				target.mergedIntoMemberId !== null
			) {
				return { ok: false as const, reason: "conflict" as const };
			}

			await mergeTripMembers(db, {
				eventId: createId(),
				tripId: input.tripId,
				sourceMemberId: source.id,
				targetMemberId: target.id,
				actorMemberId: access.member.id,
				kind: "approval",
				now: resolvedAt,
				requestId: request.id,
			});
			return {
				ok: true as const,
				resolution: { requestId: request.id, status: "approved" as const },
			};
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

		async renameMember(input: TripMemberRenameInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (!access.member.isHost && access.member.id !== input.memberId) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			const member = await renameTripMember(db, {
				tripId: input.tripId,
				memberId: input.memberId,
				displayName: input.displayName,
			});
			if (member === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			return {
				ok: true as const,
				member: { memberId: member.id, displayName: member.displayName },
			};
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
		async create(input: ReceiptCreateInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const scanId = input.scanId;
			let scan: ReceiptScan | null = null;
			if (scanId !== undefined) {
				scan = await getReceiptScan(db, scanId);
				if (
					scan === null ||
					scan.tripId !== access.trip.id ||
					!(await isScanOwner(scan, access.member.id))
				) {
					return { ok: false as const, reason: "not_found" as const };
				}
				if (scan.receiptId !== null || scan.status === "processing") {
					return { ok: false as const, reason: "conflict" as const };
				}
			}

			const reconciliation = reconcileReceiptAmounts(input);
			if (reconciliation.computedTotalCents < 0) {
				return { ok: false as const, reason: "invalid_amounts" as const };
			}

			const createdAt = now();
			const receiptId = createId();
			const items = input.items.map((item, index) => ({
				id: createId(),
				description: item.description,
				quantity: item.quantity,
				unitPriceCents: item.unitPriceCents,
				totalCents: item.totalCents,
				sortOrder: index,
			}));

			const receiptInput = {
				id: receiptId,
				tripId: access.trip.id,
				createdByMemberId: access.member.id,
				merchant: normalizeReceiptMerchant(input.merchant),
				purchasedAt: input.purchasedAt ?? null,
				taxCents: input.taxCents,
				tipCents: input.tipCents,
				serviceChargeCents: input.serviceChargeCents,
				discountCents: input.discountCents,
				totalCents: input.totalCents,
				now: createdAt,
				items,
			};

			if (scan === null) {
				await createReceiptWithItems(db, receiptInput);
			} else {
				const created = await createReceiptFromScanWithItems(db, {
					...receiptInput,
					scanId: scan.id,
				});
				if (!created) {
					return { ok: false as const, reason: "conflict" as const };
				}
			}

			const detail = await loadReceiptDetail(receiptId, caller);
			if (detail === null) {
				throw new Error("Receipt disappeared after creation");
			}
			return { ok: true as const, receipt: detail };
		},

		async get(input: ReceiptGetInput, caller: AuthPrincipal) {
			return loadReceiptDetail(input.receiptId, caller);
		},

		async list(input: ReceiptListInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return null;
			}

			const rows = await listReceiptSummariesForTrip(db, {
				tripId: access.trip.id,
				limit: MAX_TRIP_RECEIPTS + 1,
			});
			const truncated = rows.length > MAX_TRIP_RECEIPTS;
			const visible = truncated ? rows.slice(0, MAX_TRIP_RECEIPTS) : rows;

			return {
				tripId: access.trip.id,
				receipts: visible.map(({ receipt, itemCount, itemsCents }) => {
					const extrasCents =
						receipt.taxCents +
						receipt.tipCents +
						receipt.serviceChargeCents -
						receipt.discountCents;
					return {
						id: receipt.id,
						tripId: receipt.tripId,
						merchant: receipt.merchant,
						purchasedAt: receipt.purchasedAt,
						createdByMemberId: receipt.createdByMemberId,
						createdAt: receipt.createdAt.toISOString(),
						updatedAt: receipt.updatedAt.toISOString(),
						confirmedAt: receipt.confirmedAt?.toISOString() ?? null,
						itemCount,
						totalCents: toCents(receipt.totalCents),
						itemsCents: toCents(itemsCents),
						reconciles: itemsCents + extrasCents === receipt.totalCents,
					};
				}),
				truncated,
			} satisfies ReceiptListResponse;
		},

		async update(input: ReceiptUpdateInput, caller: AuthPrincipal) {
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

			const reconciliation = reconcileReceiptAmounts(input);
			if (reconciliation.computedTotalCents < 0) {
				return { ok: false as const, reason: "invalid_amounts" as const };
			}

			const updatedAt = now();
			const applied = await updateReceiptDraft(db, {
				receiptId: receipt.id,
				merchant: normalizeReceiptMerchant(input.merchant),
				purchasedAt: input.purchasedAt ?? null,
				taxCents: input.taxCents,
				tipCents: input.tipCents,
				serviceChargeCents: input.serviceChargeCents,
				discountCents: input.discountCents,
				totalCents: input.totalCents,
				now: updatedAt,
				items: input.items.map((item, index) => ({
					id: createId(),
					description: item.description,
					quantity: item.quantity,
					unitPriceCents: item.unitPriceCents,
					totalCents: item.totalCents,
					sortOrder: index,
				})),
				clearPaymentShares: receipt.totalCents !== input.totalCents,
			});

			if (!applied) {
				// The guarded batch was a no-op: re-read once to classify the race.
				const latest = await getReceipt(db, receipt.id);
				if (latest === null) {
					return { ok: false as const, reason: "not_found" as const };
				}
				if (latest.confirmedAt !== null) {
					return { ok: false as const, reason: "receipt_confirmed" as const };
				}
				return { ok: false as const, reason: "conflict" as const };
			}

			const detail = await loadReceiptDetail(receipt.id, caller);
			if (detail === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			return { ok: true as const, receipt: detail };
		},

		async confirm(input: ReceiptGetInput, caller: AuthPrincipal) {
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

			const mayConfirm =
				access.member.isHost ||
				(await isReceiptCreator(receipt, access.member.id, receipt.tripId));
			if (!mayConfirm) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			if (receipt.confirmedAt !== null) {
				const detail = await loadReceiptDetail(receipt.id, caller);
				if (detail === null) {
					return { ok: false as const, reason: "not_found" as const };
				}
				return { ok: true as const, receipt: detail };
			}

			const confirmed = await confirmReceiptIfConsistent(db, {
				receiptId: receipt.id,
				now: now(),
			});
			const detail = await loadReceiptDetail(receipt.id, caller);
			if (detail === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (confirmed || detail.confirmedAt !== null) {
				return { ok: true as const, receipt: detail };
			}

			// The UPDATE affected no rows. Re-read the receipt so the caller gets a
			// specific reason instead of a generic failure. The SQL re-checked
			// every invariant atomically; these reads only classify the result.
			if (
				!detail.reconciles ||
				detail.items.length === 0 ||
				detail.totalCents <= 0
			) {
				return {
					ok: false as const,
					reason: "reconciliation_mismatch" as const,
				};
			}
			if (!detail.paymentSharesReconcile) {
				return { ok: false as const, reason: "amount_mismatch" as const };
			}
			return { ok: false as const, reason: "reconciliation_mismatch" as const };
		},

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

	async function loadStoredObservations(
		scan: ReceiptScan,
		bucket: R2Bucket,
	): Promise<OcrObservationSet> {
		if (scan.observationsKey === null) {
			throw new Error("Succeeded scan is missing its observations key");
		}
		const object = await bucket.get(scan.observationsKey);
		if (object === null) {
			throw new Error("Succeeded scan is missing its stored observations");
		}
		const parsed = v.safeParse(ocrObservationSetSchema, await object.json());
		if (!parsed.success) {
			throw new Error("Stored OCR observations failed validation");
		}
		return parsed.output;
	}

	async function loadSucceededScanResult(
		scan: ReceiptScan,
		bucket: R2Bucket,
	): Promise<ReceiptScanProcessResult> {
		const observations = await loadStoredObservations(scan, bucket);
		return {
			scanId: scan.id,
			status: "succeeded",
			observations,
			errorCode: null,
		};
	}

	async function markScanFailed(
		scanId: string,
		errorCode: ReceiptScanErrorCode,
	): Promise<ReceiptScanProcessOutcome> {
		await failReceiptScan(db, { scanId, errorCode, now: now() });
		return {
			ok: true,
			result: {
				scanId,
				status: "failed",
				observations: null,
				errorCode,
			},
		};
	}

	const extraction: ExtractionService = {
		async parse(input: ReceiptScanParseInput, caller: AuthPrincipal) {
			const scan = await getReceiptScan(db, input.scanId);
			if (scan === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const access = await findTripAccess(db, {
				tripId: scan.tripId,
				principalId: caller.id,
			});
			if (access === null || !(await isScanOwner(scan, access.member.id))) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (scan.status !== "succeeded") {
				return { ok: false as const, reason: "conflict" as const };
			}

			const bucket = options.receiptsBucket;
			if (bucket === undefined) {
				throw new Error("Receipt scan storage is not configured");
			}
			const observations = await loadStoredObservations(scan, bucket);
			const parsed = v.safeParse(
				receiptReviewDraftSchema,
				parseReceiptObservations(observations),
			);
			if (!parsed.success) {
				throw new Error("Parsed receipt review draft failed validation");
			}

			return {
				ok: true as const,
				result: { scanId: scan.id, draft: parsed.output },
			};
		},

		async process(
			input: ReceiptScanProcessInput,
			caller: AuthPrincipal,
		): Promise<ReceiptScanProcessOutcome> {
			const scan = await getReceiptScan(db, input.scanId);
			if (scan === null) {
				return { ok: false, reason: "not_found" };
			}

			const access = await findTripAccess(db, {
				tripId: scan.tripId,
				principalId: caller.id,
			});
			if (access === null || !(await isScanOwner(scan, access.member.id))) {
				return { ok: false, reason: "not_found" };
			}

			const bucket = options.receiptsBucket;
			if (scan.status === "succeeded") {
				if (bucket === undefined) {
					throw new Error("Receipt scan storage is not configured");
				}
				return {
					ok: true,
					result: await loadSucceededScanResult(scan, bucket),
				};
			}
			if (scan.status === "processing") {
				return { ok: false, reason: "conflict" };
			}

			const decision = await checkRateLimit(db, {
				scope: "receipt.scan.process",
				identifier: caller.id,
				config: options.scanProcessRateLimit ?? DEFAULT_SCAN_PROCESS_RATE_LIMIT,
				now: now(),
				pepper: options.rateLimitPepper,
			});
			if (!decision.allowed) {
				return {
					ok: false,
					reason: "rate_limited",
					retryAfterSeconds: decision.retryAfterSeconds,
				};
			}

			const claimed = await claimReceiptScanForProcessing(db, {
				scanId: scan.id,
				now: now(),
			});
			if (claimed === null) {
				const latest = await getReceiptScan(db, scan.id);
				if (latest?.status === "succeeded") {
					if (bucket === undefined) {
						throw new Error("Receipt scan storage is not configured");
					}
					return {
						ok: true,
						result: await loadSucceededScanResult(latest, bucket),
					};
				}
				return { ok: false, reason: "conflict" };
			}

			if (bucket === undefined || options.ocrProvider === undefined) {
				return markScanFailed(claimed.id, "configuration");
			}

			let imageBytes: Uint8Array;
			try {
				const image = await bucket.get(claimed.imageKey);
				if (image === null) {
					return markScanFailed(claimed.id, "storage_error");
				}
				imageBytes = new Uint8Array(await image.arrayBuffer());
			} catch {
				return markScanFailed(claimed.id, "storage_error");
			}

			let output: OcrProviderOutput;
			try {
				output = await options.ocrProvider.recognize({
					bytes: imageBytes,
					contentType: claimed.imageContentType,
				});
			} catch (error) {
				if (error instanceof OcrProviderError) {
					return markScanFailed(claimed.id, error.code);
				}
				console.error(
					"Unexpected OCR provider error",
					error instanceof Error ? error.name : "unknown",
				);
				return markScanFailed(claimed.id, "unavailable");
			}

			const parsed = v.safeParse(ocrObservationSetSchema, output.observations);
			if (!parsed.success) {
				return markScanFailed(claimed.id, "invalid_response");
			}
			const observations: OcrObservationSet = parsed.output;
			const rawResponseKey = receiptScanRawResponseKey(claimed.id);
			const observationsKey = receiptScanObservationsKey(claimed.id);

			try {
				await Promise.all([
					bucket.put(rawResponseKey, output.rawResponse, {
						httpMetadata: { contentType: "application/json" },
					}),
					bucket.put(observationsKey, JSON.stringify(observations), {
						httpMetadata: { contentType: "application/json" },
					}),
				]);
			} catch {
				return markScanFailed(claimed.id, "storage_error");
			}

			const completed = await completeReceiptScan(db, {
				scanId: claimed.id,
				provider: observations.provider,
				providerVersion: observations.providerVersion,
				providerModel: observations.model,
				rawResponseKey,
				observationsKey,
				now: now(),
			});
			if (completed === null) {
				throw new Error("Receipt scan state changed while completing");
			}

			return {
				ok: true,
				result: {
					scanId: completed.id,
					status: "succeeded",
					observations,
					errorCode: null,
				},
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

		async assign(input: ItemClaimAssignInput, caller: AuthPrincipal) {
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
			const currentlyClaimed = existing !== null;
			if (input.claimed === currentlyClaimed) {
				return {
					ok: true as const,
					claim: {
						itemId: input.itemId,
						memberId: input.memberId,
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
						memberId: input.memberId,
						actorMemberId: access.member.id,
						now: transitionNow,
					});
				} catch (error) {
					if (!isUniqueConstraintError(error)) {
						throw error;
					}
				}
			} else {
				await removeItemClaim(db, {
					eventId: createId(),
					itemId: input.itemId,
					memberId: input.memberId,
					actorMemberId: access.member.id,
					now: transitionNow,
					action: "moderated_removed",
				});
			}

			return {
				ok: true as const,
				claim: {
					itemId: input.itemId,
					memberId: input.memberId,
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

	function toQuickSplitSummary(row: QuickSplit): QuickSplitSummary {
		return {
			id: row.id,
			title: row.title,
			currency: "EUR",
			totalCents: toCents(row.totalCents),
			participantCount: row.participantCount,
			itemCount: row.itemCount,
			createdAt: row.createdAt.toISOString(),
		};
	}

	const quickSplits: QuickSplitService = {
		async save(input: QuickSplitSaveInput, caller: AuthPrincipal) {
			let computed: ReturnType<typeof splitReceipt>;
			try {
				computed = splitReceipt({
					participants: input.members.map((member) => member.id),
					items: input.items.map((item) => ({
						id: item.id,
						totalCents: item.totalCents,
					})),
					claims: Object.fromEntries(
						input.items.map((item) => [item.id, item.claimantIds]),
					),
					taxCents: input.taxCents,
					tipCents: input.tipCents,
				});
			} catch {
				return { ok: false as const, reason: "invalid" as const };
			}

			if (computed.totalCents <= 0) {
				return { ok: false as const, reason: "empty" as const };
			}

			const sharesByMember = new Map(
				computed.participants.map((share) => [share.participantId, share]),
			);
			const members: Array<QuickSplitPayload["members"][number]> = [];
			for (const member of input.members) {
				const share = sharesByMember.get(member.id);
				if (share === undefined) {
					return { ok: false as const, reason: "invalid" as const };
				}
				members.push({
					id: member.id,
					name: member.name,
					itemsCents: share.itemsCents,
					extrasCents: share.extrasCents,
					totalCents: share.totalCents,
				});
			}
			const payload: QuickSplitPayload = {
				merchant:
					input.merchant !== undefined && input.merchant.length > 0
						? input.merchant
						: null,
				purchasedAt: input.purchasedAt ?? null,
				members,
				items: input.items,
				taxCents: input.taxCents,
				tipCents: input.tipCents,
				unclaimedItemsCents: computed.unclaimedItemsCents,
				unclaimedExtrasCents: computed.unclaimedExtrasCents,
				totalCents: computed.totalCents,
			};

			const row = await insertQuickSplit(db, {
				id: createId(),
				ownerPrincipalId: caller.id,
				title:
					input.title !== undefined && input.title.length > 0
						? input.title
						: (input.items[0]?.description ?? "Quick split"),
				currency: "EUR",
				totalCents: computed.totalCents,
				participantCount: input.members.length,
				itemCount: input.items.length,
				payload: JSON.stringify(payload),
				now: now(),
			});
			return { ok: true as const, split: toQuickSplitSummary(row) };
		},

		async list(caller: AuthPrincipal): Promise<QuickSplitListResponse> {
			const rows = await listQuickSplitsForPrincipal(db, caller.id);
			return { splits: rows.map(toQuickSplitSummary) };
		},

		async get(input: QuickSplitGetInput, caller: AuthPrincipal) {
			const row = await getQuickSplitForPrincipal(db, {
				id: input.splitId,
				ownerPrincipalId: caller.id,
			});
			if (row === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			let payload: QuickSplitPayload;
			try {
				payload = v.parse(
					quickSplitPayloadSchema,
					JSON.parse(row.payload) as unknown,
				);
			} catch {
				throw new Error(`Saved quick split ${row.id} has an invalid payload`);
			}
			const split: QuickSplitDetail = {
				id: row.id,
				title: row.title,
				currency: "EUR",
				merchant: payload.merchant ?? null,
				purchasedAt: payload.purchasedAt ?? null,
				createdAt: row.createdAt.toISOString(),
				members: payload.members,
				items: payload.items,
				taxCents: payload.taxCents,
				tipCents: payload.tipCents,
				unclaimedItemsCents: payload.unclaimedItemsCents,
				unclaimedExtrasCents: payload.unclaimedExtrasCents,
				totalCents: payload.totalCents,
			};
			return { ok: true as const, split };
		},
	};

	const balance: BalanceService = {
		async getTrip(input, caller) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return null;
			}
			return loadTripBalance(db, access.trip);
		},
	};

	function isActiveTripMember(member: TripMember): boolean {
		return member.removedAt === null && member.mergedIntoMemberId === null;
	}

	const settlement: SettlementService = {
		async record(input: SettlementRecordInput, caller: AuthPrincipal) {
			const access = await findTripAccess(db, {
				tripId: input.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const integrity = await checkSettlementIntegrity(db, {
				tripId: input.tripId,
				fromMemberId: input.fromMemberId,
				toMemberId: input.toMemberId,
			});
			if (!integrity.ok) {
				switch (integrity.reason) {
					case "trip_not_found":
						return { ok: false as const, reason: "not_found" as const };
					case "members_identical":
						return { ok: false as const, reason: "same_principal" as const };
					case "member_not_found":
					case "member_not_in_trip":
						return { ok: false as const, reason: "invalid_member" as const };
				}
			}

			const ledger = await loadTripLedger(db, access.trip);
			const fromMember = ledger.people.memberById.get(input.fromMemberId);
			const toMember = ledger.people.memberById.get(input.toMemberId);
			if (
				fromMember === undefined ||
				toMember === undefined ||
				!isActiveTripMember(fromMember) ||
				!isActiveTripMember(toMember)
			) {
				return { ok: false as const, reason: "invalid_member" as const };
			}

			const fromPrincipal = ledger.people.principalByMember.get(fromMember.id);
			const toPrincipal = ledger.people.principalByMember.get(toMember.id);
			const callerPrincipal = ledger.people.principalByMember.get(
				access.member.id,
			);
			if (
				fromPrincipal === undefined ||
				toPrincipal === undefined ||
				callerPrincipal === undefined
			) {
				throw new Error("Settlement member is missing a principal mapping");
			}
			if (fromPrincipal === toPrincipal) {
				return { ok: false as const, reason: "same_principal" as const };
			}
			if (!access.member.isHost && fromPrincipal !== callerPrincipal) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			// The cap is principal-wide so any creditor/debtor pair is allowed,
			// not only the exact pair simplifyDebts suggests (ADR-0016). It is a
			// read-check-write: D1 cannot express the receipt-derived split in a
			// conditional insert, so a concurrent overpayment can still pass.
			const fromNet = netForPrincipal(ledger, fromPrincipal);
			const toNet = netForPrincipal(ledger, toPrincipal);
			const payerDebtCents = Math.max(-fromNet, 0);
			const payeeCreditCents = Math.max(toNet, 0);
			if (
				input.amountCents > payerDebtCents ||
				input.amountCents > payeeCreditCents
			) {
				return {
					ok: false as const,
					reason: "amount_exceeds_balance" as const,
				};
			}

			const created = await createSettlement(db, {
				id: createId(),
				tripId: access.trip.id,
				fromMemberId: fromMember.id,
				toMemberId: toMember.id,
				amountCents: input.amountCents,
				recordedAt: now(),
				createdByMemberId: access.member.id,
			});
			return {
				ok: true as const,
				settlement: toSettlementSummary(created, ledger.people),
			};
		},

		async void(input: SettlementVoidInput, caller: AuthPrincipal) {
			const existing = await getSettlement(db, input.settlementId);
			if (existing === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const access = await findTripAccess(db, {
				tripId: existing.tripId,
				principalId: caller.id,
			});
			if (access === null) {
				return { ok: false as const, reason: "not_found" as const };
			}
			if (!access.member.isHost) {
				return { ok: false as const, reason: "forbidden" as const };
			}

			const voided = await voidSettlement(db, {
				settlementId: existing.id,
				voidedByMemberId: access.member.id,
				now: now(),
			});
			// A repeated or concurrent void affected no row; return the current
			// row as an idempotent success without overwriting its metadata.
			const current = voided ?? (await getSettlement(db, existing.id));
			if (current === null) {
				return { ok: false as const, reason: "not_found" as const };
			}

			const people = await loadTripPeople(db, existing.tripId);
			return {
				ok: true as const,
				settlement: toSettlementSummary(current, people),
			};
		},
	};

	return {
		trips,
		receipts,
		extraction,
		claims,
		balance,
		settlement,
		quickSplits,
	};
}
