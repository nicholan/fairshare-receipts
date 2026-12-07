import { describe, expect, test } from "bun:test";
import { type ReceiptDetail, toCents } from "@fairshare/shared";

import {
	allocatedPaymentShareCents,
	computedTotalCents,
	emptyReceiptDraft,
	lineTotalText,
	newDraftItem,
	parsePaymentShareDraft,
	parseReceiptDraft,
	paymentShareDraftFromShares,
	receiptDraftFromDetail,
} from "./draft";

const detail: ReceiptDetail = {
	id: "receipt_1",
	tripId: "trip_1",
	currency: "EUR",
	merchant: "Trattoria",
	purchasedAt: "2026-12-05",
	createdByMemberId: "member_1",
	createdAt: "2026-12-05T10:00:00.000Z",
	updatedAt: "2026-12-05T10:00:00.000Z",
	confirmedAt: null,
	viewerMemberId: "member_1",
	canEdit: true,
	canModerateClaims: false,
	items: [
		{
			id: "item_1",
			description: "Pasta",
			quantity: 2,
			unitPriceCents: toCents(1200),
			totalCents: toCents(2400),
			sortOrder: 0,
		},
	],
	claims: [],
	paymentShares: [],
	taxCents: toCents(150),
	tipCents: toCents(0),
	serviceChargeCents: toCents(0),
	discountCents: toCents(0),
	totalCents: toCents(2550),
	itemsCents: toCents(2400),
	extrasCents: toCents(150),
	computedTotalCents: toCents(2550),
	discrepancyCents: toCents(0),
	reconciles: true,
	paymentSharesTotalCents: toCents(0),
	paymentSharesReconcile: false,
};

describe("receipt draft", () => {
	test("starts with one empty item and today's date", () => {
		const draft = emptyReceiptDraft();

		expect(draft.items).toHaveLength(1);
		expect(draft.merchant).toBe("");
		expect(draft.purchasedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(draft.total).toBe("");
	});

	test("parses a complete draft into the shared contract", () => {
		const result = parseReceiptDraft({
			merchant: "  Trattoria  ",
			purchasedAt: "2026-12-05",
			items: [
				{
					key: "a",
					description: "  Pasta  ",
					quantity: "2",
					unitPrice: "12.00",
					total: "24.00",
				},
			],
			tax: "1.50",
			tip: "",
			serviceCharge: "",
			discount: "",
			total: "25.50",
		});

		expect(result.ok).toBe(true);
		if (!result.ok) {
			throw new Error(result.message);
		}
		expect(result.input).toMatchObject({
			merchant: "Trattoria",
			purchasedAt: "2026-12-05",
			items: [
				{
					description: "Pasta",
					quantity: 2,
					unitPriceCents: 1200,
					totalCents: 2400,
				},
			],
			taxCents: 150,
			tipCents: 0,
			serviceChargeCents: 0,
			discountCents: 0,
			totalCents: 2550,
		});
	});

	test("treats an empty merchant and date as absent", () => {
		const result = parseReceiptDraft({
			...emptyReceiptDraft(),
			purchasedAt: "",
			items: [newDraftItem({ description: "Coffee", total: "3.50" })],
			total: "3.50",
		});

		expect(result.ok).toBe(true);
		if (!result.ok) {
			throw new Error(result.message);
		}
		expect(result.input.merchant).toBeNull();
		expect(result.input.purchasedAt).toBeNull();
	});

	test("reports the first invalid field", () => {
		const base = {
			...emptyReceiptDraft(),
			items: [newDraftItem({ description: "Pasta", total: "10.00" })],
			total: "10.00",
		};

		expect(parseReceiptDraft(base).ok).toBe(true);
		expect(parseReceiptDraft({ ...base, total: "0" }).ok).toBe(false);
		expect(
			parseReceiptDraft({
				...base,
				items: [newDraftItem({ description: "", total: "10.00" })],
			}).ok,
		).toBe(false);
		expect(
			parseReceiptDraft({
				...base,
				items: [newDraftItem({ description: "Pasta", total: "abc" })],
			}).ok,
		).toBe(false);
		expect(
			parseReceiptDraft({
				...base,
				items: [
					newDraftItem({
						description: "Pasta",
						quantity: "1000",
						total: "10.00",
					}),
				],
			}).ok,
		).toBe(false);
	});

	test("computes the live total and tolerates unparseable fields", () => {
		const draft = {
			...emptyReceiptDraft(),
			items: [newDraftItem({ description: "Pasta", total: "20.00" })],
			tax: "2.00",
			tip: "1.00",
			discount: "0.50",
			total: "22.50",
		};

		expect(computedTotalCents(draft)).toBe(toCents(2250));
		expect(
			computedTotalCents({
				...draft,
				items: [newDraftItem({ description: "Pasta", total: "?" })],
			}),
		).toBeNull();
	});

	test("round-trips a detail through the editor state", () => {
		const draft = receiptDraftFromDetail(detail);
		expect(draft.merchant).toBe("Trattoria");
		expect(draft.items[0]?.quantity).toBe("2");
		expect(draft.items[0]?.unitPrice).toBe("12.00");
		expect(draft.tax).toBe("1.50");
		expect(draft.total).toBe("25.50");

		const result = parseReceiptDraft(draft);
		expect(result.ok).toBe(true);
		if (!result.ok) {
			throw new Error(result.message);
		}
		expect(result.input.items[0]?.totalCents).toBe(toCents(2400));
		expect(result.input.totalCents).toBe(toCents(2550));
	});

	test("derives a row total from quantity and unit price", () => {
		expect(lineTotalText("2", "12.50")).toBe("25.00");
		expect(lineTotalText("0.5", "3.00")).toBe("1.50");
		expect(lineTotalText("2", "")).toBeNull();
	});
});

describe("payment share draft", () => {
	const memberIds = ["member_1", "member_2", "member_3"];

	test("formats existing shares for editing", () => {
		expect(
			paymentShareDraftFromShares([
				{ memberId: "member_1", amountCents: toCents(1200) },
				{ memberId: "member_2", amountCents: toCents(800) },
			]),
		).toEqual({ member_1: "12.00", member_2: "8.00" });
	});

	test("parses a single payer and a split that sums exactly", () => {
		const single = parsePaymentShareDraft({
			draft: { member_1: "20.00" },
			memberIds,
			totalCents: toCents(2000),
		});
		expect(single.ok).toBe(true);
		if (!single.ok) {
			throw new Error(single.message);
		}
		expect(single.shares).toEqual([
			{ memberId: "member_1", amountCents: toCents(2000) },
		]);

		const split = parsePaymentShareDraft({
			draft: { member_1: "12,50", member_2: "7.50", member_3: "" },
			memberIds,
			totalCents: toCents(2000),
		});
		expect(split.ok).toBe(true);
		if (!split.ok) {
			throw new Error(split.message);
		}
		expect(split.shares).toEqual([
			{ memberId: "member_1", amountCents: toCents(1250) },
			{ memberId: "member_2", amountCents: toCents(750) },
		]);
	});

	test("treats zero or blank rows as absent payers", () => {
		const result = parsePaymentShareDraft({
			draft: { member_1: "20.00", member_2: "0", member_3: "  " },
			memberIds,
			totalCents: toCents(2000),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) {
			throw new Error(result.message);
		}
		expect(result.shares).toHaveLength(1);
	});

	test("rejects unparseable, negative, missing, and inexact amounts", () => {
		expect(
			parsePaymentShareDraft({
				draft: { member_1: "abc" },
				memberIds,
				totalCents: toCents(2000),
			}).ok,
		).toBe(false);
		expect(
			parsePaymentShareDraft({
				draft: { member_1: "-1.00" },
				memberIds,
				totalCents: toCents(2000),
			}).ok,
		).toBe(false);
		const empty = parsePaymentShareDraft({
			draft: {},
			memberIds,
			totalCents: toCents(2000),
		});
		expect(empty.ok).toBe(false);
		if (empty.ok) {
			throw new Error("expected an empty payer list to fail");
		}
		expect(empty.message).toContain("at least one payer");

		const short = parsePaymentShareDraft({
			draft: { member_1: "10.00" },
			memberIds,
			totalCents: toCents(2000),
		});
		expect(short.ok).toBe(false);
		if (short.ok) {
			throw new Error("expected an inexact split to fail");
		}
		expect(short.message).toContain("10.00");

		expect(
			parsePaymentShareDraft({
				draft: { member_1: "25.00" },
				memberIds,
				totalCents: toCents(2000),
			}).ok,
		).toBe(false);
	});

	test("previews the allocated sum and tolerates bad input", () => {
		expect(
			allocatedPaymentShareCents(
				{ member_1: "12.00", member_2: "8.00" },
				memberIds,
			),
		).toBe(toCents(2000));
		expect(allocatedPaymentShareCents({ member_1: "12.00" }, memberIds)).toBe(
			toCents(1200),
		);
		expect(allocatedPaymentShareCents({ member_1: "?" }, memberIds)).toBeNull();
	});
});
