import * as v from "valibot";

import { type Cents, sumCents, toCents, ZERO_CENTS } from "../money";
import {
	centsSchema,
	currencyCodeSchema,
	idSchema,
	isoTimestampSchema,
	signedCentsSchema,
} from "./common";

const ISO_DATE_OR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;

/** Bounds an untrusted item array before it reaches split or persistence code. */
export const MAX_RECEIPT_ITEMS = 200;

export const itemDescriptionSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "Item description is required"),
	v.maxLength(200, "Item description is too long"),
);

export const itemQuantitySchema = v.pipe(
	v.number(),
	v.minValue(0, "Quantity cannot be negative"),
	v.maxValue(999, "Quantity is unrealistically large"),
);

export const receiptMerchantSchema = v.pipe(
	v.string(),
	v.trim(),
	v.maxLength(120, "Merchant name is too long"),
);

/** A printed purchase date or timestamp; never parsed as a database time. */
export const purchasedAtSchema = v.pipe(
	v.string(),
	v.trim(),
	v.regex(
		ISO_DATE_OR_TIMESTAMP,
		"Purchase date must be an ISO date or timestamp",
	),
	v.maxLength(100, "Purchase date is too long"),
);

const receiptItemFields = {
	description: itemDescriptionSchema,
	quantity: itemQuantitySchema,
	unitPriceCents: centsSchema,
	totalCents: centsSchema,
};

export const extractedItemSchema = v.object(receiptItemFields);

/** Manual receipt entry uses the same item fields but rejects unknown keys. */
export const receiptItemInputSchema = v.strictObject(receiptItemFields);

/** A persisted receipt item, including its server-assigned identifiers. */
export const receiptItemSchema = v.strictObject({
	...receiptItemFields,
	id: idSchema,
	sortOrder: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

/**
 * The contract for LLM receipt extraction. Keep this authoritative: the model
 * output is parsed against it and user corrections are validated with it too.
 */
export const receiptExtractionSchema = v.object({
	merchant: v.optional(v.nullable(receiptMerchantSchema)),
	purchasedAt: v.optional(v.nullable(purchasedAtSchema)),
	/** Required: extracted currency is never guessed (ADR-0006). */
	currency: currencyCodeSchema,
	items: v.pipe(
		v.array(extractedItemSchema),
		v.minLength(1, "A receipt needs at least one item"),
		v.maxLength(MAX_RECEIPT_ITEMS, "Receipt has too many items"),
	),
	taxCents: v.optional(centsSchema, ZERO_CENTS),
	tipCents: v.optional(centsSchema, ZERO_CENTS),
	serviceChargeCents: v.optional(centsSchema, ZERO_CENTS),
	/** Absolute, non-negative discount. */
	discountCents: v.optional(centsSchema, ZERO_CENTS),
	totalCents: centsSchema,
});

export type ExtractedItem = v.InferOutput<typeof extractedItemSchema>;

export type ReceiptExtraction = v.InferOutput<typeof receiptExtractionSchema>;

export type ReceiptExtractionInput = v.InferInput<
	typeof receiptExtractionSchema
>;

export interface ReceiptReconciliation {
	readonly itemsCents: Cents;
	/** tax + tip + service - discount; may be negative when discount is larger. */
	readonly extrasCents: Cents;
	/** items + tax + tip + service - discount */
	readonly computedTotalCents: Cents;
	readonly declaredTotalCents: Cents;
	/** declared - computed; non-zero means the receipt needs review. */
	readonly discrepancyCents: Cents;
	readonly reconciles: boolean;
}

export type ExtractionReconciliation = ReceiptReconciliation;

export interface ReceiptReconciliationInput {
	readonly items: readonly { readonly totalCents: Cents }[];
	readonly taxCents: Cents;
	readonly tipCents: Cents;
	readonly serviceChargeCents: Cents;
	readonly discountCents: Cents;
	readonly totalCents: Cents;
}

/**
 * Checks that a receipt's items and extras add up to its declared total. It is
 * shared by extraction review and receipt confirmation so both use identical
 * integer-cent arithmetic.
 */
export function reconcileReceiptAmounts(
	input: ReceiptReconciliationInput,
): ReceiptReconciliation {
	const itemsCents = sumCents(input.items.map((item) => item.totalCents));
	const extrasCents = toCents(
		input.taxCents +
			input.tipCents +
			input.serviceChargeCents -
			input.discountCents,
	);
	const computedTotalCents = toCents(itemsCents + extrasCents);
	const discrepancyCents = toCents(input.totalCents - computedTotalCents);

	return {
		itemsCents,
		extrasCents,
		computedTotalCents,
		declaredTotalCents: input.totalCents,
		discrepancyCents,
		reconciles: discrepancyCents === ZERO_CENTS,
	};
}

/**
 * Checks that the extracted line items actually add up to the printed total.
 * LLMs routinely drop a line, so this is surfaced to the user instead of
 * silently trusting the model.
 */
export function reconcileExtraction(
	extraction: ReceiptExtraction,
): ReceiptReconciliation {
	return reconcileReceiptAmounts(extraction);
}

export type ReceiptValidationResult =
	| {
			readonly ok: true;
			readonly value: ReceiptExtraction;
			readonly reconciliation: ExtractionReconciliation;
	  }
	| { readonly ok: false; readonly issues: readonly string[] };

/** Validates raw (LLM or user supplied) data against the extraction contract. */
export function validateReceiptExtraction(
	input: unknown,
): ReceiptValidationResult {
	const result = v.safeParse(receiptExtractionSchema, input);

	if (!result.success) {
		return {
			ok: false,
			issues: result.issues.map((issue) => issue.message ?? "Invalid value"),
		};
	}

	return {
		ok: true,
		value: result.output,
		reconciliation: reconcileExtraction(result.output),
	};
}

/** Bounds the number of payer rows an untrusted request can submit. */
export const MAX_PAYMENT_SHARES = 100;

/** A strictly positive integer amount of cents. */
export const positiveCentsSchema = v.pipe(
	centsSchema,
	v.check((value) => value > 0, "Amount must be positive"),
);

/** One member's part of a receipt total, in EUR integer cents (ADR-0012). */
export const paymentShareSchema = v.strictObject({
	memberId: idSchema,
	amountCents: positiveCentsSchema,
});

/**
 * Replaces the full payment-share set for a receipt. The server verifies that
 * the shares sum exactly to the receipt total; member ids must be unique.
 */
export const receiptPaymentSharesSetInputSchema = v.strictObject({
	receiptId: idSchema,
	shares: v.pipe(
		v.array(paymentShareSchema),
		v.minLength(1, "A receipt needs at least one payment share"),
		v.maxLength(MAX_PAYMENT_SHARES, "Too many payment shares"),
		v.check(
			(shares) =>
				new Set(shares.map((share) => share.memberId)).size === shares.length,
			"Payment share members must be unique",
		),
	),
});

export const receiptPaymentSharesResponseSchema = v.strictObject({
	receiptId: idSchema,
	totalCents: centsSchema,
	shares: v.pipe(
		v.array(paymentShareSchema),
		v.minLength(1, "A receipt needs at least one payment share"),
		v.maxLength(MAX_PAYMENT_SHARES, "Too many payment shares"),
	),
});

/** True when the shares sum exactly to the receipt total. */
export function paymentSharesSumToTotal(
	shares: readonly { readonly amountCents: Cents }[],
	totalCents: Cents,
): boolean {
	return sumCents(shares.map((share) => share.amountCents)) === totalCents;
}

export type PaymentShare = v.InferOutput<typeof paymentShareSchema>;

export type ReceiptPaymentSharesSetInput = v.InferOutput<
	typeof receiptPaymentSharesSetInputSchema
>;

export type ReceiptPaymentSharesResponse = v.InferOutput<
	typeof receiptPaymentSharesResponseSchema
>;

/** Manual receipt entry; the server assigns receipt/item ids and sort order. */
export const receiptCreateInputSchema = v.strictObject({
	tripId: idSchema,
	merchant: v.optional(v.nullable(receiptMerchantSchema)),
	purchasedAt: v.optional(v.nullable(purchasedAtSchema)),
	items: v.pipe(
		v.array(receiptItemInputSchema),
		v.minLength(1, "A receipt needs at least one item"),
		v.maxLength(MAX_RECEIPT_ITEMS, "Receipt has too many items"),
	),
	taxCents: v.optional(centsSchema, ZERO_CENTS),
	tipCents: v.optional(centsSchema, ZERO_CENTS),
	serviceChargeCents: v.optional(centsSchema, ZERO_CENTS),
	discountCents: v.optional(centsSchema, ZERO_CENTS),
	/** Zero-total receipts are outside the 1..N payment-share model for now. */
	totalCents: positiveCentsSchema,
});

/** Shared input for reading or confirming one receipt. */
export const receiptGetInputSchema = v.strictObject({
	receiptId: idSchema,
});

export const receiptClaimSchema = v.strictObject({
	itemId: idSchema,
	memberId: idSchema,
	createdAt: isoTimestampSchema,
});

/**
 * The server-authoritative receipt view. It includes the active claims and
 * payment shares, the computed reconciliation, and the caller's capabilities.
 * It deliberately omits `imageKey` and principal ids.
 */
export const receiptDetailSchema = v.strictObject({
	id: idSchema,
	tripId: idSchema,
	currency: currencyCodeSchema,
	merchant: v.nullable(receiptMerchantSchema),
	purchasedAt: v.nullable(purchasedAtSchema),
	createdByMemberId: v.nullable(idSchema),
	createdAt: isoTimestampSchema,
	updatedAt: isoTimestampSchema,
	confirmedAt: v.nullable(isoTimestampSchema),
	viewerMemberId: idSchema,
	canEdit: v.boolean(),
	canModerateClaims: v.boolean(),
	items: v.pipe(
		v.array(receiptItemSchema),
		v.maxLength(MAX_RECEIPT_ITEMS, "Receipt has too many items"),
	),
	claims: v.array(receiptClaimSchema),
	paymentShares: v.array(paymentShareSchema),
	taxCents: centsSchema,
	tipCents: centsSchema,
	serviceChargeCents: centsSchema,
	discountCents: centsSchema,
	totalCents: centsSchema,
	itemsCents: centsSchema,
	extrasCents: signedCentsSchema,
	computedTotalCents: signedCentsSchema,
	discrepancyCents: signedCentsSchema,
	reconciles: v.boolean(),
	paymentSharesTotalCents: centsSchema,
	paymentSharesReconcile: v.boolean(),
});

export type ReceiptItemInput = v.InferOutput<typeof receiptItemInputSchema>;

export type ReceiptCreateInput = v.InferOutput<typeof receiptCreateInputSchema>;

export type ReceiptGetInput = v.InferOutput<typeof receiptGetInputSchema>;

export type ReceiptClaim = v.InferOutput<typeof receiptClaimSchema>;

export type ReceiptDetail = v.InferOutput<typeof receiptDetailSchema>;

export type ReceiptItem = v.InferOutput<typeof receiptItemSchema>;
