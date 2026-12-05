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
});

/** A trip as seen by one caller's own membership. */
export const tripSummarySchema = v.strictObject({
	id: idSchema,
	name: tripNameSchema,
	currency: currencyCodeSchema,
	createdAt: isoTimestampSchema,
	membership: tripMemberSummarySchema,
});

/** A trip the caller may open; `viewerMemberId` identifies the caller's row. */
export const tripDetailSchema = v.strictObject({
	id: idSchema,
	name: tripNameSchema,
	currency: currencyCodeSchema,
	createdAt: isoTimestampSchema,
	viewerMemberId: idSchema,
	members: v.pipe(
		v.array(tripMemberSummarySchema),
		v.minLength(1, "A trip needs at least the host membership"),
	),
});

export const tripListResponseSchema = v.strictObject({
	trips: v.array(tripSummarySchema),
});

export const tripJoinInputSchema = v.strictObject({
	// People copy codes with spaces or lowercase; normalize before validating,
	// but still reject ambiguous alphabet characters.
	code: v.pipe(
		v.string(),
		v.trim(),
		v.toUpperCase(),
		v.regex(JOIN_CODE_REGEX, "Join code must be 6 unambiguous characters"),
	),
	displayName: displayNameSchema,
});

/** Host-only invite capability. `expiresAt` is null for pre-policy rows. */
export const tripJoinCodeResponseSchema = v.strictObject({
	code: joinCodeSchema,
	expiresAt: v.nullable(isoTimestampSchema),
});

/** Replaces the full claim set of one item; an empty array unclaims it. */
export const claimSetInputSchema = v.object({
	itemId: idSchema,
	memberIds: v.pipe(
		v.array(idSchema),
		v.maxLength(100, "Too many claimants for one item"),
	),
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

export type TripSummary = v.InferOutput<typeof tripSummarySchema>;

export type TripDetail = v.InferOutput<typeof tripDetailSchema>;

export type TripListResponse = v.InferOutput<typeof tripListResponseSchema>;

export type TripJoinInput = v.InferOutput<typeof tripJoinInputSchema>;

export type TripJoinCodeResponse = v.InferOutput<
	typeof tripJoinCodeResponseSchema
>;

export type ClaimSetInput = v.InferOutput<typeof claimSetInputSchema>;

export type ReceiptItemsUpdateInput = v.InferOutput<
	typeof receiptItemsUpdateSchema
>;

export type SettlementRecordInput = v.InferOutput<
	typeof settlementRecordInputSchema
>;
