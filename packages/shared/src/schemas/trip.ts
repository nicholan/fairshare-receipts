import * as v from "valibot";

import { ZERO_CENTS } from "../money";
import {
	centsSchema,
	currencyCodeSchema,
	displayNameSchema,
	idSchema,
	isoTimestampSchema,
	JOIN_CODE_REGEX,
	joinCodeSchema,
	MEMBER_INVITE_CODE_LENGTH,
	MEMBER_INVITE_CODE_REGEX,
} from "./common";
import {
	itemDescriptionSchema,
	itemQuantitySchema,
	MAX_RECEIPT_ITEMS,
} from "./receipt";

const tripNameSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "Trip name is required"),
	v.maxLength(80, "Trip name is too long"),
);

/**
 * Strict on purpose: a legacy `participantNames` field must be rejected rather
 * than silently dropped. Invite placeholders need an explicit identity/claim
 * design and are deferred (ADR-0010).
 */
export const tripCreateInputSchema = v.strictObject({
	name: tripNameSchema,
	/** Required: the client must state the currency (ADR-0006). */
	currency: currencyCodeSchema,
	/** Display name for the authenticated host; never an identity input. */
	hostName: displayNameSchema,
});

export const tripGetInputSchema = v.object({
	tripId: idSchema,
});

export const tripMemberSummarySchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
	isHost: v.boolean(),
	/** Host-created member without a real participant yet (ADR-0013). */
	isPlaceholder: v.boolean(),
});

/** Upper bound on host-created membership rows per trip. */
export const MAX_TRIP_MEMBERS = 50;

/** Host-only placeholder creation. */
export const tripAddMemberInputSchema = v.strictObject({
	tripId: idSchema,
	displayName: displayNameSchema,
});

/** Host-only per-member invite token creation. */
export const tripMemberInviteCreateInputSchema = v.strictObject({
	tripId: idSchema,
	memberId: idSchema,
});

/** A six-character, unambiguous, short-lived single-use personal invite code. */
export const memberInviteCodeSchema = v.pipe(
	v.string(),
	v.trim(),
	v.toUpperCase(),
	v.regex(
		MEMBER_INVITE_CODE_REGEX,
		`Member invite code must be ${MEMBER_INVITE_CODE_LENGTH} unambiguous characters`,
	),
);

export const tripMemberInviteCreateResponseSchema = v.strictObject({
	code: memberInviteCodeSchema,
	expiresAt: isoTimestampSchema,
});

/** Host-only list of pending requests to link a joiner to a placeholder. */
export const tripMemberLinkRequestSchema = v.strictObject({
	requestId: idSchema,
	placeholderMemberId: idSchema,
	placeholderDisplayName: displayNameSchema,
	requesterMemberId: idSchema,
	requesterDisplayName: displayNameSchema,
	createdAt: isoTimestampSchema,
});

export const tripMemberLinkRequestsResponseSchema = v.strictObject({
	requests: v.array(tripMemberLinkRequestSchema),
});

export const tripResolveMemberLinkRequestInputSchema = v.strictObject({
	tripId: idSchema,
	requestId: idSchema,
	approve: v.boolean(),
});

export const tripMemberLinkRequestResolveResponseSchema = v.strictObject({
	requestId: idSchema,
	status: v.picklist(["approved", "denied"]),
});

/** Host-only recovery linking of an orphaned guest membership. */
export const tripLinkMemberInputSchema = v.strictObject({
	tripId: idSchema,
	sourceMemberId: idSchema,
	targetMemberId: idSchema,
});

export const tripLinkMemberResponseSchema = v.strictObject({
	sourceMemberId: idSchema,
	targetMemberId: idSchema,
});

/** Host can rename any active member; a member can rename themself. */
export const tripMemberRenameInputSchema = v.strictObject({
	tripId: idSchema,
	memberId: idSchema,
	displayName: displayNameSchema,
});

export const tripMemberRenameResponseSchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
});

/** A trip as seen by one caller's own membership. */
export const tripSummarySchema = v.strictObject({
	id: idSchema,
	name: tripNameSchema,
	currency: currencyCodeSchema,
	createdAt: isoTimestampSchema,
	membership: tripMemberSummarySchema,
});

/** Host-only claim moderation policy (ADR-0012). */
export const claimModerationModeSchema = v.picklist([
	"host_only",
	"host_and_receipt_creator",
]);

/** A trip the caller may open; `viewerMemberId` identifies the caller's row. */
export const tripDetailSchema = v.strictObject({
	id: idSchema,
	name: tripNameSchema,
	currency: currencyCodeSchema,
	createdAt: isoTimestampSchema,
	viewerMemberId: idSchema,
	claimModerationMode: claimModerationModeSchema,
	members: v.pipe(
		v.array(tripMemberSummarySchema),
		v.minLength(1, "A trip needs at least the host membership"),
	),
});

export const tripListResponseSchema = v.strictObject({
	trips: v.array(tripSummarySchema),
});

const normalizedJoinCodeSchema = v.pipe(
	v.string(),
	v.trim(),
	v.toUpperCase(),
	v.regex(JOIN_CODE_REGEX, "Join code must be 6 unambiguous characters"),
);

const optionalJoinCodeSchema = v.optional(normalizedJoinCodeSchema);

/** Pre-join lookup for optional offline-member claiming. */
export const tripJoinPreviewInputSchema = v.strictObject({
	code: normalizedJoinCodeSchema,
});

export const tripJoinPreviewMemberSchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
});

export const tripJoinPreviewResponseSchema = v.strictObject({
	tripName: tripNameSchema,
	currency: currencyCodeSchema,
	placeholders: v.array(tripJoinPreviewMemberSchema),
});

/**
 * Join with exactly one credential: the generic trip join code (optionally
 * requesting a placeholder link), or a single-use per-member invite token.
 */
export const tripJoinInputSchema = v.pipe(
	v.strictObject({
		code: optionalJoinCodeSchema,
		memberInviteCode: v.optional(memberInviteCodeSchema),
		/**
		 * Required with the generic join code. A personal invite already names
		 * the placeholder, so the joiner does not need to supply a name.
		 */
		displayName: v.optional(displayNameSchema),
		linkMemberId: v.optional(idSchema),
	}),
	v.check(
		(input) =>
			(input.code !== undefined) !== (input.memberInviteCode !== undefined),
		"Provide exactly one join code or member invite code",
	),
	v.check(
		(input) => input.code === undefined || input.displayName !== undefined,
		"A display name is required with the trip join code",
	),
	v.check(
		(input) => input.linkMemberId === undefined || input.code !== undefined,
		"linkMemberId requires the trip join code",
	),
);

/** Host-only invite capability. `expiresAt` is null for pre-policy rows. */
export const tripJoinCodeResponseSchema = v.strictObject({
	code: joinCodeSchema,
	expiresAt: v.nullable(isoTimestampSchema),
});

/** Host-only recovery candidates: old guest rows and active target members. */
export const tripRecoveryCandidatesInputSchema = v.strictObject({
	tripId: idSchema,
});

export const tripRecoveryCandidateSchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
});

export const tripRecoveryCandidatesResponseSchema = v.strictObject({
	sources: v.array(tripRecoveryCandidateSchema),
	targets: v.array(tripRecoveryCandidateSchema),
});

/** Host-only claim moderation update (ADR-0012). */
export const tripClaimModerationUpdateInputSchema = v.strictObject({
	tripId: idSchema,
	mode: claimModerationModeSchema,
});

export const tripClaimModerationResponseSchema = v.strictObject({
	tripId: idSchema,
	mode: claimModerationModeSchema,
});

/**
 * Self-service claim toggle. The server derives the member id from the caller's
 * active membership; a client-supplied member id is deliberately absent and is
 * rejected by the strict object (ADR-0012).
 */
export const itemClaimSetInputSchema = v.strictObject({
	itemId: idSchema,
	claimed: v.boolean(),
});

/**
 * Host/enabled-creator assignment for another member, including a placeholder
 * (ADR-0013). Requires a confirmed receipt and follows the same settlement
 * freeze as other claim mutations.
 */
export const itemClaimAssignInputSchema = v.strictObject({
	itemId: idSchema,
	memberId: idSchema,
	claimed: v.boolean(),
});

export const itemClaimSetResponseSchema = v.strictObject({
	itemId: idSchema,
	memberId: idSchema,
	claimed: v.boolean(),
});

/** Host/creator moderation removes one specific member's claim. */
export const itemClaimModerateInputSchema = v.strictObject({
	itemId: idSchema,
	memberId: idSchema,
});

export const itemClaimModerateResponseSchema = v.strictObject({
	itemId: idSchema,
	memberId: idSchema,
	removed: v.boolean(),
});

/** User corrections to extracted items, validated with the same item schema. */
export const receiptItemsUpdateSchema = v.object({
	receiptId: idSchema,
	items: v.pipe(
		v.array(
			v.object({
				id: idSchema,
				description: itemDescriptionSchema,
				quantity: itemQuantitySchema,
				totalCents: centsSchema,
			}),
		),
		v.minLength(1, "A receipt needs at least one item"),
		v.maxLength(MAX_RECEIPT_ITEMS, "Receipt has too many items"),
	),
	taxCents: v.optional(centsSchema, ZERO_CENTS),
	tipCents: v.optional(centsSchema, ZERO_CENTS),
	serviceChargeCents: v.optional(centsSchema, ZERO_CENTS),
	discountCents: v.optional(centsSchema, ZERO_CENTS),
});

/**
 * Member ids here are per-trip identities. Balance/cross-trip aggregation must
 * map them to the stable principal id before calling `simplifyAcrossTrips`.
 */
export const settlementRecordInputSchema = v.object({
	tripId: idSchema,
	fromMemberId: idSchema,
	toMemberId: idSchema,
	amountCents: centsSchema,
});

export type TripCreateInput = v.InferOutput<typeof tripCreateInputSchema>;

export type TripGetInput = v.InferOutput<typeof tripGetInputSchema>;

export type TripMemberSummary = v.InferOutput<typeof tripMemberSummarySchema>;

export type TripMemberRenameInput = v.InferOutput<
	typeof tripMemberRenameInputSchema
>;

export type TripMemberRenameResponse = v.InferOutput<
	typeof tripMemberRenameResponseSchema
>;

export type TripSummary = v.InferOutput<typeof tripSummarySchema>;

export type TripDetail = v.InferOutput<typeof tripDetailSchema>;

export type TripListResponse = v.InferOutput<typeof tripListResponseSchema>;

export type TripJoinInput = v.InferOutput<typeof tripJoinInputSchema>;

export type TripJoinPreviewInput = v.InferOutput<
	typeof tripJoinPreviewInputSchema
>;

export type TripJoinPreviewMember = v.InferOutput<
	typeof tripJoinPreviewMemberSchema
>;

export type TripJoinPreviewResponse = v.InferOutput<
	typeof tripJoinPreviewResponseSchema
>;

export type TripRecoveryCandidatesInput = v.InferOutput<
	typeof tripRecoveryCandidatesInputSchema
>;

export type TripRecoveryCandidate = v.InferOutput<
	typeof tripRecoveryCandidateSchema
>;

export type TripRecoveryCandidatesResponse = v.InferOutput<
	typeof tripRecoveryCandidatesResponseSchema
>;

export type TripAddMemberInput = v.InferOutput<typeof tripAddMemberInputSchema>;

export type TripMemberInviteCreateInput = v.InferOutput<
	typeof tripMemberInviteCreateInputSchema
>;

export type TripMemberInviteCreateResponse = v.InferOutput<
	typeof tripMemberInviteCreateResponseSchema
>;

export type TripMemberLinkRequest = v.InferOutput<
	typeof tripMemberLinkRequestSchema
>;

export type TripMemberLinkRequestsResponse = v.InferOutput<
	typeof tripMemberLinkRequestsResponseSchema
>;

export type TripResolveMemberLinkRequestInput = v.InferOutput<
	typeof tripResolveMemberLinkRequestInputSchema
>;

export type TripMemberLinkRequestResolveResponse = v.InferOutput<
	typeof tripMemberLinkRequestResolveResponseSchema
>;

export type TripLinkMemberInput = v.InferOutput<
	typeof tripLinkMemberInputSchema
>;

export type TripLinkMemberResponse = v.InferOutput<
	typeof tripLinkMemberResponseSchema
>;

export type TripJoinCodeResponse = v.InferOutput<
	typeof tripJoinCodeResponseSchema
>;

export type ClaimModerationMode = v.InferOutput<
	typeof claimModerationModeSchema
>;

export type TripClaimModerationUpdateInput = v.InferOutput<
	typeof tripClaimModerationUpdateInputSchema
>;

export type TripClaimModerationResponse = v.InferOutput<
	typeof tripClaimModerationResponseSchema
>;

export type ItemClaimSetInput = v.InferOutput<typeof itemClaimSetInputSchema>;

export type ItemClaimAssignInput = v.InferOutput<
	typeof itemClaimAssignInputSchema
>;

export type ItemClaimSetResponse = v.InferOutput<
	typeof itemClaimSetResponseSchema
>;

export type ItemClaimModerateInput = v.InferOutput<
	typeof itemClaimModerateInputSchema
>;

export type ItemClaimModerateResponse = v.InferOutput<
	typeof itemClaimModerateResponseSchema
>;

export type ReceiptItemsUpdateInput = v.InferOutput<
	typeof receiptItemsUpdateSchema
>;

export type SettlementRecordInput = v.InferOutput<
	typeof settlementRecordInputSchema
>;
