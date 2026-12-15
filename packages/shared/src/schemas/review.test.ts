import { describe, expect, test } from "bun:test";
import * as v from "valibot";

import { toCents } from "../money";
import { receiptCreateInputSchema } from "./receipt";
import {
	receiptReviewDraftSchema,
	receiptReviewIssueCodeSchema,
} from "./review";

const draft = {
	merchant: null,
	purchasedAt: null,
	currency: null,
	items: [
		{
			description: "Coffee",
			quantity: null,
			unitPriceCents: null,
			totalCents: toCents(350),
		},
	],
	taxCents: null,
	tipCents: null,
	serviceChargeCents: null,
	discountCents: null,
	totalCents: toCents(350),
	issues: [{ code: "currency_not_found" as const, field: "currency" as const }],
};

describe("receipt review contracts", () => {
	test("parses a partial review draft", () => {
		const parsed = v.parse(receiptReviewDraftSchema, draft);
		expect(parsed.items[0]?.description).toBe("Coffee");
		expect(parsed.items[0]?.unitPriceCents).toBeNull();
		expect(parsed.issues).toEqual([
			{ code: "currency_not_found", field: "currency" },
		]);
	});

	test("rejects unknown review issue codes", () => {
		expect(v.safeParse(receiptReviewIssueCodeSchema, "made_up").success).toBe(
			false,
		);
		expect(
			v.safeParse(receiptReviewDraftSchema, {
				...draft,
				issues: [{ code: "made_up" }],
			}).success,
		).toBe(false);
	});

	test("receipt creation accepts an optional scan id and still rejects unknown keys", () => {
		const base = {
			tripId: "trip_1",
			items: [
				{
					description: "Coffee",
					quantity: 1,
					unitPriceCents: toCents(350),
					totalCents: toCents(350),
				},
			],
			totalCents: toCents(350),
		};
		expect(
			v.parse(receiptCreateInputSchema, { ...base, scanId: "scan_1" }),
		).toMatchObject({ scanId: "scan_1" });
		expect(
			v.safeParse(receiptCreateInputSchema, { ...base, imageKey: "r2/key" })
				.success,
		).toBe(false);
	});
});
