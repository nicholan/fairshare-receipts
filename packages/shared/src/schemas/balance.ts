import * as v from "valibot";

import {
	centsSchema,
	currencyCodeSchema,
	displayNameSchema,
	idSchema,
	signedCentsSchema,
} from "./common";
import { positiveCentsSchema } from "./receipt";

/** Any active trip member may read the trip's current balances. */
export const tripBalanceGetInputSchema = v.strictObject({
	tripId: idSchema,
});

/** One principal's settled position, keyed by a representative trip member. */
export const tripBalanceMemberSchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
	paidCents: centsSchema,
	owedCents: centsSchema,
	/** Positive means the member is owed money; negative means they owe. */
	netCents: signedCentsSchema,
});

/** One suggested transfer from `simplifyDebts`; never a recorded settlement. */
export const tripBalanceTransferSchema = v.strictObject({
	fromMemberId: idSchema,
	toMemberId: idSchema,
	amountCents: positiveCentsSchema,
});

/**
 * A trip's receipt-derived balances. Only confirmed receipts contribute;
 * unclaimed items/extras stay in an explicit bucket and are not redistributed.
 */
export const tripBalanceSchema = v.strictObject({
	tripId: idSchema,
	currency: currencyCodeSchema,
	members: v.array(tripBalanceMemberSchema),
	transfers: v.array(tripBalanceTransferSchema),
	/** Unclaimed items plus their proportional extras. */
	unclaimedCents: centsSchema,
	totalPaidCents: centsSchema,
	totalOwedCents: centsSchema,
	confirmedReceiptCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
	/** A settlement exists; amounts are still receipt-derived until the lifecycle lands. */
	settlementsRecorded: v.boolean(),
});

export type TripBalanceGetInput = v.InferOutput<
	typeof tripBalanceGetInputSchema
>;

export type TripBalanceMember = v.InferOutput<typeof tripBalanceMemberSchema>;

export type TripBalanceTransfer = v.InferOutput<
	typeof tripBalanceTransferSchema
>;

export type TripBalance = v.InferOutput<typeof tripBalanceSchema>;
