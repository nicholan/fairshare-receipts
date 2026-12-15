import { describe, expect, test } from "bun:test";
import { type ReceiptReviewDraft, toCents } from "@fairshare/shared";

import { describeReviewIssues, receiptDraftFromReviewDraft } from "./review";

describe("receipt review draft prefill", () => {
	test("maps the review draft into editable form fields", () => {
		const review: ReceiptReviewDraft = {
			merchant: "Cafe",
			purchasedAt: "2026-12-05",
			currency: "EUR",
			items: [
				{
					description: "Coffee",
					quantity: 2,
					unitPriceCents: toCents(350),
					totalCents: toCents(700),
				},
				{
					description: "Cake",
					quantity: null,
					unitPriceCents: null,
					totalCents: toCents(500),
				},
			],
			taxCents: null,
			tipCents: toCents(100),
			serviceChargeCents: null,
			discountCents: toCents(50),
			totalCents: toCents(1200),
			issues: [
				{
					code: "item_unit_price_missing",
					field: "items",
					itemIndex: 1,
				},
				{
					code: "currency_not_found",
					field: "currency",
				},
			],
		};

		const draft = receiptDraftFromReviewDraft(review);

		expect(draft.merchant).toBe("Cafe");
		expect(draft.purchasedAt).toBe("2026-12-05");
		expect(draft.items.map(({ key: _key, ...item }) => item)).toEqual([
			{
				description: "Coffee",
				quantity: "2",
				unitPrice: "3.50",
				total: "7.00",
			},
			{
				description: "Cake",
				quantity: "",
				unitPrice: "",
				total: "5.00",
			},
		]);
		expect(draft.tax).toBe("");
		expect(draft.tip).toBe("1.00");
		expect(draft.serviceCharge).toBe("");
		expect(draft.discount).toBe("0.50");
		expect(draft.total).toBe("12.00");
	});

	test("keeps missing values blank and supplies one editable row", () => {
		const draft = receiptDraftFromReviewDraft({
			merchant: null,
			purchasedAt: null,
			currency: null,
			items: [],
			taxCents: null,
			tipCents: null,
			serviceChargeCents: null,
			discountCents: null,
			totalCents: null,
			issues: [{ code: "missing_items", field: "items" }],
		});

		expect(draft).toMatchObject({
			merchant: "",
			purchasedAt: "",
			tax: "",
			tip: "",
			serviceCharge: "",
			discount: "",
			total: "",
		});
		expect(draft.items).toHaveLength(1);
		expect(draft.items[0]).toMatchObject({
			description: "",
			quantity: "1",
			unitPrice: "",
			total: "",
		});
	});

	test("describes issues with item context and removes duplicates", () => {
		expect(
			describeReviewIssues([
				{ code: "missing_total", field: "totalCents" },
				{ code: "missing_total", field: "totalCents" },
				{ code: "item_unit_price_missing", field: "items", itemIndex: 0 },
				{ code: "unsupported_currency", field: "currency" },
			]),
		).toEqual([
			"No total was recognized; enter it manually or use another photo.",
			"Item 1: The unit price could not be derived exactly; check this item.",
			"This receipt appears to use another currency. FairShare only supports EUR.",
		]);
	});
});
