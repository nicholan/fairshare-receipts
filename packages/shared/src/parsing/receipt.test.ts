import { describe, expect, test } from "bun:test";
import * as v from "valibot";

import { toCents } from "../money";
import {
	type OcrObservationSet,
	ocrObservationSetSchema,
} from "../schemas/ocr";
import {
	receiptReviewDraftSchema,
	receiptScanParseInputSchema,
	receiptScanParseResultSchema,
} from "../schemas/review";
import { parseReceiptObservations } from "./receipt";

function makeObservations(
	lines: readonly string[],
	options: { readonly withGeometry?: boolean } = {},
): OcrObservationSet {
	const withGeometry = options.withGeometry ?? true;
	const pageHeight = 1_000;
	const pageWidth = 1_000;

	return {
		version: 1,
		provider: "test_ocr",
		providerVersion: "test",
		model: "test-model",
		text: lines.join("\n"),
		pages: [
			{
				width: pageWidth,
				height: pageHeight,
				blocks: lines.map((line, lineIndex) => ({
					paragraphs: [
						{
							words: line
								.split(/\s+/)
								.filter((word) => word.length > 0)
								.map((text, wordIndex) => ({
									text,
									...(withGeometry
										? {
												boundingBox: {
													x: 50_000 + wordIndex * 90_000,
													y: 100_000 + lineIndex * 70_000,
													width: 80_000,
													height: 40_000,
												},
											}
										: {}),
								})),
						},
					],
				})),
			},
		],
	};
}

const completeReceipt = [
	"FAIRSHARE CAFE",
	"2026-12-15",
	"Coffee 3.50",
	"Sandwich 7.00",
	"TOTAL €10.50",
];

describe("receipt observation parser", () => {
	test("extracts a complete simple receipt", () => {
		const observation = makeObservations(completeReceipt);
		expect(v.safeParse(ocrObservationSetSchema, observation).success).toBe(
			true,
		);
		const draft = parseReceiptObservations(observation);

		expect(v.parse(receiptReviewDraftSchema, draft)).toEqual(draft);
		expect(draft).toEqual({
			merchant: "FAIRSHARE CAFE",
			purchasedAt: "2026-12-15",
			currency: "EUR",
			items: [
				{
					description: "Coffee",
					quantity: 1,
					unitPriceCents: toCents(350),
					totalCents: toCents(350),
				},
				{
					description: "Sandwich",
					quantity: 1,
					unitPriceCents: toCents(700),
					totalCents: toCents(700),
				},
			],
			taxCents: null,
			tipCents: null,
			serviceChargeCents: null,
			discountCents: null,
			totalCents: toCents(1050),
			issues: [],
		});
	});

	test("preserves grouped European amounts and currency suffixes", () => {
		const draft = parseReceiptObservations(
			makeObservations([
				"FAIRSHARE CAFE",
				"Coffee 1.234,56 EUR",
				"TOTAL 1.234,56 EUR",
			]),
		);

		expect(draft.items).toEqual([
			{
				description: "Coffee",
				quantity: 1,
				unitPriceCents: toCents(123_456),
				totalCents: toCents(123_456),
			},
		]);
		expect(draft.totalCents).toBe(toCents(123_456));
		expect(draft.issues).toEqual([]);
	});

	test("parses extras, discounts, and quantities without floating-point money", () => {
		const draft = parseReceiptObservations(
			makeObservations([
				"FAIRSHARE CAFE",
				"2 x Coffee 7.00",
				"VAT 0.84",
				"DISCOUNT -0.50",
				"SUBTOTAL 7.00",
				"TOTAL €7.34",
			]),
		);

		expect(draft.items).toEqual([
			{
				description: "Coffee",
				quantity: 2,
				unitPriceCents: toCents(350),
				totalCents: toCents(700),
			},
		]);
		expect(draft.taxCents).toBe(toCents(84));
		expect(draft.discountCents).toBe(toCents(50));
		expect(draft.totalCents).toBe(toCents(734));
		expect(draft.issues).toEqual([]);
	});

	test("marks an indivisible quantity-derived unit price instead of rounding", () => {
		const draft = parseReceiptObservations(
			makeObservations(["3 x Coffee 10.00", "TOTAL €10.00"]),
		);

		expect(draft.items[0]).toEqual({
			description: "Coffee",
			quantity: 3,
			unitPriceCents: null,
			totalCents: toCents(1000),
		});
		expect(draft.issues).toEqual([
			{
				code: "item_unit_price_missing",
				field: "items",
				itemIndex: 0,
			},
		]);
	});

	test("reports missing and ambiguous totals", () => {
		const missing = parseReceiptObservations(
			makeObservations(["FAIRSHARE CAFE", "Coffee 3.50", "EUR"]),
		);
		expect(missing.totalCents).toBeNull();
		expect(missing.issues).toEqual([
			{ code: "missing_total", field: "totalCents" },
		]);

		const ambiguous = parseReceiptObservations(
			makeObservations(["Coffee 3.50", "TOTAL €3.50", "GRAND TOTAL €4.00"]),
		);
		expect(ambiguous.totalCents).toBeNull();
		expect(ambiguous.issues).toEqual([
			{ code: "ambiguous_total", field: "totalCents" },
		]);
	});

	test("reports missing items and reconciliation mismatches", () => {
		const noItems = parseReceiptObservations(
			makeObservations(["FAIRSHARE CAFE", "TOTAL €10.50"]),
		);
		expect(noItems.items).toEqual([]);
		expect(noItems.issues).toEqual([{ code: "missing_items", field: "items" }]);

		const mismatch = parseReceiptObservations(
			makeObservations(["Coffee 3.50", "TOTAL €4.00"]),
		);
		expect(mismatch.totalCents).toBe(toCents(400));
		expect(mismatch.issues).toEqual([
			{ code: "reconciliation_mismatch", field: "totalCents" },
		]);
	});

	test("handles currency evidence conservatively", () => {
		const missing = parseReceiptObservations(
			makeObservations(["Coffee 3.50", "TOTAL 3.50"]),
		);
		expect(missing.currency).toBeNull();
		expect(missing.issues).toEqual([
			{ code: "currency_not_found", field: "currency" },
		]);

		const unsupported = parseReceiptObservations(
			makeObservations(["Coffee $3.50", "TOTAL $3.50"]),
		);
		expect(unsupported.currency).toBeNull();
		expect(unsupported.issues).toEqual([
			{ code: "unsupported_currency", field: "currency" },
		]);
	});

	test("parses explicit date formats and flags ambiguous dates", () => {
		const dotted = parseReceiptObservations(
			makeObservations(["15.12.2026", "Coffee 3.50", "TOTAL €3.50"]),
		);
		expect(dotted.purchasedAt).toBe("2026-12-15");

		const ambiguous = parseReceiptObservations(
			makeObservations(["15/12/2026", "Coffee 3.50", "TOTAL €3.50"]),
		);
		expect(ambiguous.purchasedAt).toBeNull();
		expect(ambiguous.issues).toEqual([
			{ code: "ambiguous_date", field: "purchasedAt" },
		]);
	});

	test("does not treat a label-prefixed item description as a total", () => {
		const draft = parseReceiptObservations(
			makeObservations(["FAIRSHARE CAFE", "TOTAL CEREAL 3.50", "TOTAL €3.50"]),
		);
		expect(draft.items).toEqual([
			{
				description: "TOTAL CEREAL",
				quantity: 1,
				unitPriceCents: toCents(350),
				totalCents: toCents(350),
			},
		]);
		expect(draft.issues).toEqual([]);
	});

	test("falls back to word order when geometry is missing", () => {
		const draft = parseReceiptObservations(
			makeObservations(completeReceipt, { withGeometry: false }),
		);

		expect(draft.merchant).toBe("FAIRSHARE CAFE");
		expect(draft.items.map((item) => item.description)).toEqual([
			"Coffee",
			"Sandwich",
		]);
		expect(draft.issues).toEqual([{ code: "missing_geometry" }]);
	});

	test("validates scan parse contracts", () => {
		const draft = parseReceiptObservations(makeObservations(completeReceipt));
		const parsed = v.parse(receiptScanParseResultSchema, {
			scanId: "scan_1",
			draft,
		});
		expect(parsed.draft.totalCents).toBe(toCents(1050));
		expect(v.parse(receiptScanParseInputSchema, { scanId: "scan_1" })).toEqual({
			scanId: "scan_1",
		});
	});
});
