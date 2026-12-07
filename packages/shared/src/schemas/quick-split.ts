import * as v from "valibot";

import type { Cents } from "../money";
import {
	centsSchema,
	currencyCodeSchema,
	idSchema,
	isoTimestampSchema,
} from "./common";

export const MAX_QUICK_SPLIT_MEMBERS = 20;
export const MAX_QUICK_SPLIT_ITEMS = 100;

export const quickSplitMemberInputSchema = v.strictObject({
	id: idSchema,
	name: v.pipe(
		v.string(),
		v.trim(),
		v.minLength(1, "Member name is required"),
		v.maxLength(40, "Member name is too long"),
	),
});

export const quickSplitItemInputSchema = v.strictObject({
	id: idSchema,
	description: v.pipe(
		v.string(),
		v.trim(),
		v.minLength(1, "Item description is required"),
		v.maxLength(80, "Item description is too long"),
	),
	totalCents: centsSchema,
	claimantIds: v.array(idSchema),
});

export const quickSplitTitleSchema = v.pipe(
	v.string(),
	v.trim(),
	v.maxLength(80, "Title is too long"),
);

/**
 * A saved quick split is an account-scoped snapshot of the local calculator.
 * The server recomputes shares with `splitReceipt`; this contract validates
 * the shape and that every claim references a member before persistence.
 */
export const quickSplitSaveInputSchema = v.pipe(
	v.strictObject({
		title: v.optional(quickSplitTitleSchema),
		members: v.pipe(
			v.array(quickSplitMemberInputSchema),
			v.minLength(1, "Add at least one person"),
			v.maxLength(MAX_QUICK_SPLIT_MEMBERS, "Too many people"),
		),
		items: v.pipe(
			v.array(quickSplitItemInputSchema),
			v.minLength(1, "Add at least one item"),
			v.maxLength(MAX_QUICK_SPLIT_ITEMS, "Too many items"),
		),
		taxCents: centsSchema,
		tipCents: centsSchema,
	}),
	v.check(
		(input) =>
			new Set(input.members.map((member) => member.id)).size ===
			input.members.length,
		"Member ids must be unique",
	),
	v.check(
		(input) =>
			new Set(input.items.map((item) => item.id)).size === input.items.length,
		"Item ids must be unique",
	),
	v.check((input) => {
		const memberIds = new Set(input.members.map((member) => member.id));
		return input.items.every((item) =>
			item.claimantIds.every((memberId) => memberIds.has(memberId)),
		);
	}, "Every claimed item must reference a known member"),
	v.check(
		(input) =>
			input.items.every(
				(item) => new Set(item.claimantIds).size === item.claimantIds.length,
			),
		"Item claimants must be unique",
	),
	v.check(
		(input) =>
			input.items.reduce(
				(total, item) => total + item.totalCents,
				input.taxCents + input.tipCents,
			) > 0,
		"Total must be greater than zero",
	),
);

export const quickSplitSummarySchema = v.strictObject({
	id: idSchema,
	title: v.pipe(v.string(), v.maxLength(80)),
	currency: currencyCodeSchema,
	totalCents: centsSchema,
	participantCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	itemCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	createdAt: isoTimestampSchema,
});

export const quickSplitListResponseSchema = v.strictObject({
	splits: v.array(quickSplitSummarySchema),
});

export type QuickSplitMemberInput = v.InferOutput<
	typeof quickSplitMemberInputSchema
>;

export type QuickSplitItemInput = v.InferOutput<
	typeof quickSplitItemInputSchema
>;

export type QuickSplitSaveInput = v.InferOutput<
	typeof quickSplitSaveInputSchema
>;

export type QuickSplitSummary = v.InferOutput<typeof quickSplitSummarySchema>;

export type QuickSplitListResponse = v.InferOutput<
	typeof quickSplitListResponseSchema
>;

/** Snapshot persisted with a saved split; not part of the public list DTO. */
export interface QuickSplitPayload {
	readonly members: readonly (QuickSplitMemberInput & {
		readonly itemsCents: Cents;
		readonly extrasCents: Cents;
		readonly totalCents: Cents;
	})[];
	readonly items: readonly QuickSplitItemInput[];
	readonly taxCents: Cents;
	readonly tipCents: Cents;
	readonly unclaimedItemsCents: Cents;
	readonly unclaimedExtrasCents: Cents;
	readonly totalCents: Cents;
}
