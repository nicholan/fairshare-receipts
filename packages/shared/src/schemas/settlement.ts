import * as v from "valibot";

import { displayNameSchema, idSchema, isoTimestampSchema } from "./common";
import { positiveCentsSchema } from "./receipt";

/**
 * Records a payment between two active members of one trip (ADR-0016).
 *
 * The server derives the caller's membership and authorizes the host or the
 * payer; neither principal ids nor a recorder are accepted from the client.
 */
export const settlementRecordInputSchema = v.strictObject({
	tripId: idSchema,
	fromMemberId: idSchema,
	toMemberId: idSchema,
	amountCents: positiveCentsSchema,
});

/** Host-only soft void; the settlement row and its history are retained. */
export const settlementVoidInputSchema = v.strictObject({
	settlementId: idSchema,
});

/**
 * One settlement in the balance history. Member ids are representative trip
 * member ids after principal-merge resolution, never principal ids. A voided
 * row stays visible but is excluded from balance netting.
 */
export const settlementSummarySchema = v.strictObject({
	id: idSchema,
	fromMemberId: idSchema,
	toMemberId: idSchema,
	fromDisplayName: displayNameSchema,
	toDisplayName: displayNameSchema,
	amountCents: positiveCentsSchema,
	recordedAt: isoTimestampSchema,
	voidedAt: v.nullable(isoTimestampSchema),
});

export type SettlementRecordInput = v.InferOutput<
	typeof settlementRecordInputSchema
>;

export type SettlementVoidInput = v.InferOutput<
	typeof settlementVoidInputSchema
>;

export type SettlementSummary = v.InferOutput<typeof settlementSummarySchema>;
