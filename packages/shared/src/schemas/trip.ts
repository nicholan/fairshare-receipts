import * as v from "valibot";

import { ZERO_CENTS } from "../money";
import {
	centsSchema,
	currencyCodeSchema,
	displayNameSchema,
	idSchema,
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

export const tripCreateInputSchema = v.object({
	name: tripNameSchema,
	/** Required: the client must state the currency (ADR-0006). */
	currency: currencyCodeSchema,
	/** Display name for the authenticated host; never an identity input. */
	hostName: displayNameSchema,
	/**
	 * Optional display names for invite placeholders. The server must attach a
	 * principal when a placeholder joins and must never treat a name as access.
	 */
	participantNames: v.optional(
		v.pipe(
			v.array(displayNameSchema),
			v.maxLength(19, "Too many participants for one trip"),
		),
		[],
	),
});

export const tripJoinInputSchema = v.object({
	code: joinCodeSchema,
	displayName: displayNameSchema,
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

export type TripJoinInput = v.InferOutput<typeof tripJoinInputSchema>;

export type ClaimSetInput = v.InferOutput<typeof claimSetInputSchema>;

export type ReceiptItemsUpdateInput = v.InferOutput<
	typeof receiptItemsUpdateSchema
>;

export type SettlementRecordInput = v.InferOutput<
	typeof settlementRecordInputSchema
>;
