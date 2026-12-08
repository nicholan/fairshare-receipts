import * as v from "valibot";

import {
	centsSchema,
	currencyCodeSchema,
	displayNameSchema,
	idSchema,
	signedCentsSchema,
} from "./common";
import { positiveCentsSchema } from "./receipt";
import { settlementSummarySchema } from "./settlement";

/** Any active trip member may read the trip's current balances. */
export const tripBalanceGetInputSchema = v.strictObject({
	tripId: idSchema,
});

/**
 * One principal's position, keyed by a representative trip member. `paid` and
 * `owed` are receipt-derived; `net` is outstanding after non-voided recorded
 * settlements.
 */
export const tripBalanceMemberSchema = v.strictObject({
	memberId: idSchema,
	displayName: displayNameSchema,
	paidCents: centsSchema,
	owedCents: centsSchema,
	/** Positive means the member is still owed money; negative means they owe. */
	netCents: signedCentsSchema,
});

/** One outstanding transfer from `simplifyDebts`; never a recorded settlement. */
export const tripBalanceTransferSchema = v.strictObject({
	fromMemberId: idSchema,
	toMemberId: idSchema,
	amountCents: positiveCentsSchema,
});

/**
 * A trip's current balances. Only confirmed receipts contribute; unclaimed
 * items/extras stay in an explicit bucket and are not redistributed. Recorded,
 * non-voided settlements are netted into the member positions and therefore
 * into `transfers` (ADR-0016).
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
	/** Newest-first history, including voided rows; capped by the server. */
	settlements: v.array(settlementSummarySchema),
	/** True when older settlement history was omitted from this response. */
	settlementsTruncated: v.boolean(),
});

export type TripBalanceGetInput = v.InferOutput<
	typeof tripBalanceGetInputSchema
>;

export type TripBalanceMember = v.InferOutput<typeof tripBalanceMemberSchema>;

export type TripBalanceTransfer = v.InferOutput<
	typeof tripBalanceTransferSchema
>;

export type TripBalance = v.InferOutput<typeof tripBalanceSchema>;
