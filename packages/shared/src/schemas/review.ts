import * as v from "valibot";

import { centsSchema, currencyCodeSchema, idSchema } from "./common";
import {
	itemDescriptionSchema,
	itemQuantitySchema,
	MAX_RECEIPT_ITEMS,
	purchasedAtSchema,
	receiptMerchantSchema,
} from "./receipt";

export const MAX_REVIEW_ISSUES = 200;

/**
 * Client-safe parser review signals. These describe uncertainty in the draft
 * prefill; they are not financial validation errors.
 */
export const receiptReviewIssueCodeSchema = v.picklist([
	"missing_geometry",
	"currency_not_found",
	"unsupported_currency",
	"ambiguous_date",
	"missing_items",
	"ambiguous_item",
	"item_unit_price_missing",
	"missing_total",
	"ambiguous_total",
	"ambiguous_amount",
	"reconciliation_mismatch",
]);

export type ReceiptReviewIssueCode = v.InferOutput<
	typeof receiptReviewIssueCodeSchema
>;

export const receiptReviewIssueFieldSchema = v.picklist([
	"merchant",
	"purchasedAt",
	"currency",
	"items",
	"taxCents",
	"tipCents",
	"serviceChargeCents",
	"discountCents",
	"totalCents",
]);

export type ReceiptReviewIssueField = v.InferOutput<
	typeof receiptReviewIssueFieldSchema
>;

export const receiptReviewIssueSchema = v.strictObject({
	code: receiptReviewIssueCodeSchema,
	field: v.optional(receiptReviewIssueFieldSchema),
	itemIndex: v.optional(
		v.pipe(
			v.number(),
			v.integer(),
			v.minValue(0),
			v.maxValue(MAX_RECEIPT_ITEMS - 1),
		),
	),
});

export type ReceiptReviewIssue = v.InferOutput<typeof receiptReviewIssueSchema>;

export const receiptReviewItemSchema = v.strictObject({
	description: itemDescriptionSchema,
	quantity: v.nullable(itemQuantitySchema),
	unitPriceCents: v.nullable(centsSchema),
	totalCents: v.nullable(centsSchema),
});

export type ReceiptReviewItem = v.InferOutput<typeof receiptReviewItemSchema>;

/**
 * Non-authoritative parser output used to prefill the receipt review editor.
 * Unlike `receiptExtractionSchema`, this draft may omit fields and carries
 * issues. It is not accepted as financial data; the reviewed form must still
 * validate through the normal receipt draft contract.
 */
export const receiptReviewDraftSchema = v.strictObject({
	merchant: v.nullable(receiptMerchantSchema),
	purchasedAt: v.nullable(purchasedAtSchema),
	currency: v.nullable(currencyCodeSchema),
	items: v.pipe(
		v.array(receiptReviewItemSchema),
		v.maxLength(MAX_RECEIPT_ITEMS, "Receipt has too many items"),
	),
	taxCents: v.nullable(centsSchema),
	tipCents: v.nullable(centsSchema),
	serviceChargeCents: v.nullable(centsSchema),
	discountCents: v.nullable(centsSchema),
	totalCents: v.nullable(centsSchema),
	issues: v.pipe(
		v.array(receiptReviewIssueSchema),
		v.maxLength(MAX_REVIEW_ISSUES, "Too many review issues"),
	),
});

export type ReceiptReviewDraft = v.InferOutput<typeof receiptReviewDraftSchema>;

export const receiptScanParseInputSchema = v.strictObject({
	scanId: idSchema,
});

export type ReceiptScanParseInput = v.InferOutput<
	typeof receiptScanParseInputSchema
>;

export const receiptScanParseResultSchema = v.strictObject({
	scanId: idSchema,
	draft: receiptReviewDraftSchema,
});

export type ReceiptScanParseResult = v.InferOutput<
	typeof receiptScanParseResultSchema
>;
