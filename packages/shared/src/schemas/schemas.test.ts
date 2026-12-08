import { describe, expect, test } from "bun:test";
import * as v from "valibot";

import { toCents } from "../money";
import { plain } from "../test-helpers";
import {
	claimModerationModeSchema,
	createJoinCode,
	createMemberInviteCode,
	currencyCodeSchema,
	displayNameSchema,
	itemClaimAssignInputSchema,
	itemClaimModerateInputSchema,
	itemClaimModerateResponseSchema,
	itemClaimSetInputSchema,
	itemClaimSetResponseSchema,
	JOIN_CODE_ALPHABET,
	JOIN_CODE_LENGTH,
	joinCodeSchema,
	paymentShareSchema,
	paymentSharesSumToTotal,
	quickSplitDetailSchema,
	quickSplitListResponseSchema,
	quickSplitSaveInputSchema,
	quickSplitSummarySchema,
	receiptCreateInputSchema,
	receiptDetailSchema,
	receiptExtractionSchema,
	receiptItemsUpdateSchema,
	receiptListInputSchema,
	receiptListResponseSchema,
	receiptPaymentSharesResponseSchema,
	receiptPaymentSharesSetInputSchema,
	receiptSummarySchema,
	receiptUpdateInputSchema,
	reconcileExtraction,
	reconcileReceiptAmounts,
	settlementRecordInputSchema,
	settlementSummarySchema,
	settlementVoidInputSchema,
	signedCentsSchema,
	tripAddMemberInputSchema,
	tripBalanceGetInputSchema,
	tripBalanceSchema,
	tripClaimModerationResponseSchema,
	tripClaimModerationUpdateInputSchema,
	tripCreateInputSchema,
	tripDetailSchema,
	tripGetInputSchema,
	tripJoinCodeResponseSchema,
	tripJoinInputSchema,
	tripJoinPreviewInputSchema,
	tripJoinPreviewResponseSchema,
	tripLinkMemberInputSchema,
	tripListResponseSchema,
	tripMemberInviteCreateResponseSchema,
	tripMemberLinkRequestSchema,
	tripMemberRenameInputSchema,
	tripMemberRenameResponseSchema,
	tripRecoveryCandidatesInputSchema,
	tripRecoveryCandidatesResponseSchema,
	tripResolveMemberLinkRequestInputSchema,
	validateReceiptExtraction,
} from "./index";

const validExtraction = {
	merchant: "Trattoria",
	currency: "EUR",
	items: [
		{
			description: "Pasta",
			quantity: 2,
			unitPriceCents: 1200,
			totalCents: 2400,
		},
		{
			description: "Wine",
			quantity: 1,
			unitPriceCents: 1800,
			totalCents: 1800,
		},
	],
	taxCents: 420,
	tipCents: 300,
	totalCents: 4920,
};

describe("receiptExtractionSchema", () => {
	test("applies defaults for optional totals", () => {
		const parsed = v.parse(receiptExtractionSchema, {
			currency: "EUR",
			items: [
				{
					description: "Pasta",
					quantity: 1,
					unitPriceCents: 1200,
					totalCents: 1200,
				},
			],
			totalCents: 1200,
		});

		expect(parsed.currency).toBe("EUR");
		expect(plain(parsed.taxCents)).toBe(0);
		expect(plain(parsed.tipCents)).toBe(0);
		expect(plain(parsed.serviceChargeCents)).toBe(0);
		expect(plain(parsed.discountCents)).toBe(0);
	});

	test("requires an explicit EUR currency", () => {
		expect(() =>
			v.parse(receiptExtractionSchema, {
				items: validExtraction.items,
				totalCents: validExtraction.totalCents,
			}),
		).toThrow();
		expect(() =>
			v.parse(receiptExtractionSchema, {
				...validExtraction,
				currency: "USD",
			}),
		).toThrow(/EUR/);
	});

	test("bounds untrusted item and claimant arrays", () => {
		const items = Array.from({ length: 201 }, (_, index) => ({
			description: `Item ${index}`,
			quantity: 1,
			unitPriceCents: 100,
			totalCents: 100,
		}));

		expect(
			v.safeParse(receiptExtractionSchema, {
				currency: "EUR",
				items,
				totalCents: 20_100,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptItemsUpdateSchema, {
				receiptId: "receipt_1",
				items: items.map((item, index) => ({
					id: `item_${index}`,
					...item,
				})),
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptPaymentSharesSetInputSchema, {
				receiptId: "receipt_1",
				shares: Array.from({ length: 101 }, (_, index) => ({
					memberId: `member_${index}`,
					amountCents: 1,
				})),
			}).success,
		).toBe(false);
	});

	test("rejects fractional, negative or empty values", () => {
		expect(() =>
			v.parse(receiptExtractionSchema, {
				...validExtraction,
				totalCents: 49.2,
			}),
		).toThrow();
		expect(() =>
			v.parse(receiptExtractionSchema, { ...validExtraction, taxCents: -1 }),
		).toThrow();
		expect(() =>
			v.parse(receiptExtractionSchema, { ...validExtraction, items: [] }),
		).toThrow();
		expect(() =>
			v.parse(receiptExtractionSchema, {
				...validExtraction,
				currency: "euro",
			}),
		).toThrow();
	});
});

describe("validateReceiptExtraction", () => {
	test("returns the parsed value and reconciliation for valid input", () => {
		const result = validateReceiptExtraction(validExtraction);

		expect(result.ok).toBe(true);
		if (!result.ok) {
			throw new Error("expected valid extraction");
		}
		expect(result.value.items).toHaveLength(2);
		expect(plain(result.reconciliation.computedTotalCents)).toBe(4920);
		expect(plain(result.reconciliation.discrepancyCents)).toBe(0);
		expect(result.reconciliation.reconciles).toBe(true);
	});

	test("reports issues instead of throwing for invalid input", () => {
		const result = validateReceiptExtraction({ items: [] });

		expect(result.ok).toBe(false);
		if (result.ok) {
			throw new Error("expected invalid extraction");
		}
		expect(result.issues.length).toBeGreaterThan(0);
	});
});

describe("reconcileExtraction", () => {
	test("flags a dropped line on the receipt", () => {
		const parsed = v.parse(receiptExtractionSchema, validExtraction);
		const reconciliation = reconcileExtraction({
			...parsed,
			totalCents: toCents(parsed.totalCents + 500),
		});

		expect(reconciliation.reconciles).toBe(false);
		expect(plain(reconciliation.discrepancyCents)).toBe(500);
	});
});

describe("payment share contracts", () => {
	test("accepts positive integer shares and enforces the exact sum", () => {
		const parsed = v.parse(receiptPaymentSharesSetInputSchema, {
			receiptId: "receipt_1",
			shares: [
				{ memberId: "member_1", amountCents: 1200 },
				{ memberId: "member_2", amountCents: 800 },
			],
		});

		expect(parsed.shares.map((share) => plain(share.amountCents))).toEqual([
			1200, 800,
		]);
		expect(paymentSharesSumToTotal(parsed.shares, toCents(2000))).toBe(true);
		expect(paymentSharesSumToTotal(parsed.shares, toCents(2001))).toBe(false);
	});

	test("rejects zero, negative, fractional, duplicate, and empty shares", () => {
		for (const amountCents of [0, -1, 1.5]) {
			expect(
				v.safeParse(paymentShareSchema, {
					memberId: "member_1",
					amountCents,
				}).success,
			).toBe(false);
		}

		expect(
			v.safeParse(receiptPaymentSharesSetInputSchema, {
				receiptId: "receipt_1",
				shares: [],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptPaymentSharesSetInputSchema, {
				receiptId: "receipt_1",
				shares: [
					{ memberId: "member_1", amountCents: 1 },
					{ memberId: "member_1", amountCents: 2 },
				],
			}).success,
		).toBe(false);
	});

	test("parses a response total independently of the input contract", () => {
		const parsed = v.parse(receiptPaymentSharesResponseSchema, {
			receiptId: "receipt_1",
			totalCents: 2000,
			shares: [{ memberId: "member_1", amountCents: 2000 }],
		});

		expect(plain(parsed.totalCents)).toBe(2000);
		expect(
			v.safeParse(receiptPaymentSharesResponseSchema, {
				receiptId: "receipt_1",
				totalCents: 2000,
				shares: [],
			}).success,
		).toBe(false);
	});
});

describe("claim and moderation contracts", () => {
	test("accepts a self-service toggle without a member id", () => {
		expect(
			v.parse(itemClaimSetInputSchema, { itemId: "item_1", claimed: true }),
		).toEqual({ itemId: "item_1", claimed: true });
		expect(
			v.safeParse(itemClaimSetInputSchema, {
				itemId: "item_1",
				claimed: true,
				memberId: "member_2",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(itemClaimSetInputSchema, {
				itemId: "item_1",
				claimed: "yes",
			}).success,
		).toBe(false);
	});

	test("parses moderation inputs and their idempotent response shape", () => {
		expect(
			v.parse(itemClaimModerateInputSchema, {
				itemId: "item_1",
				memberId: "member_2",
			}),
		).toEqual({ itemId: "item_1", memberId: "member_2" });
		expect(
			v.parse(itemClaimSetResponseSchema, {
				itemId: "item_1",
				memberId: "member_1",
				claimed: false,
			}),
		).toEqual({
			itemId: "item_1",
			memberId: "member_1",
			claimed: false,
		});
		expect(
			v.parse(itemClaimModerateResponseSchema, {
				itemId: "item_1",
				memberId: "member_2",
				removed: true,
			}),
		).toEqual({ itemId: "item_1", memberId: "member_2", removed: true });
	});

	test("accepts only the two claim moderation modes", () => {
		expect(v.safeParse(claimModerationModeSchema, "host_only").success).toBe(
			true,
		);
		expect(
			v.safeParse(claimModerationModeSchema, "host_and_receipt_creator")
				.success,
		).toBe(true);
		expect(v.safeParse(claimModerationModeSchema, "creator_only").success).toBe(
			false,
		);

		expect(
			v.parse(tripClaimModerationUpdateInputSchema, {
				tripId: "trip_1",
				mode: "host_and_receipt_creator",
			}),
		).toEqual({ tripId: "trip_1", mode: "host_and_receipt_creator" });
		expect(
			v.parse(tripClaimModerationResponseSchema, {
				tripId: "trip_1",
				mode: "host_only",
			}),
		).toEqual({ tripId: "trip_1", mode: "host_only" });
	});
});

describe("receipt create and detail contracts", () => {
	const item = {
		description: "  Pasta  ",
		quantity: 2,
		unitPriceCents: 1200,
		totalCents: 2400,
	};
	const createInput = {
		tripId: "trip_1",
		merchant: "  Trattoria  ",
		purchasedAt: " 2026-12-05 ",
		items: [item],
		taxCents: 420,
		totalCents: 2820,
	};

	test("normalizes manual entry and applies zero extras", () => {
		const parsed = v.parse(receiptCreateInputSchema, createInput);

		expect(parsed.merchant).toBe("Trattoria");
		expect(parsed.purchasedAt).toBe("2026-12-05");
		expect(parsed.items[0]?.description).toBe("Pasta");
		expect(plain(parsed.tipCents)).toBe(0);
		expect(plain(parsed.serviceChargeCents)).toBe(0);
		expect(plain(parsed.discountCents)).toBe(0);

		const reconciliation = reconcileReceiptAmounts(parsed);
		expect(plain(reconciliation.computedTotalCents)).toBe(2820);
		expect(reconciliation.reconciles).toBe(true);
	});

	test("rejects empty items, zero totals, and unknown fields", () => {
		expect(
			v.safeParse(receiptCreateInputSchema, {
				...createInput,
				items: [],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptCreateInputSchema, {
				...createInput,
				totalCents: 0,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptCreateInputSchema, {
				...createInput,
				currency: "EUR",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptCreateInputSchema, {
				...createInput,
				items: [{ ...item, id: "item_1" }],
			}).success,
		).toBe(false);
	});

	test("supports negative extras and a signed discrepancy", () => {
		const parsed = v.parse(receiptCreateInputSchema, {
			tripId: "trip_1",
			items: [{ ...item, totalCents: 2400 }],
			discountCents: 500,
			totalCents: 1900,
		});
		const reconciliation = reconcileReceiptAmounts(parsed);

		expect(plain(reconciliation.extrasCents)).toBe(-500);
		expect(plain(reconciliation.computedTotalCents)).toBe(1900);
		expect(plain(reconciliation.discrepancyCents)).toBe(0);
		expect(reconciliation.reconciles).toBe(true);
		expect(v.safeParse(signedCentsSchema, -500).success).toBe(true);
		expect(v.safeParse(signedCentsSchema, 1.5).success).toBe(false);
	});

	test("parses a complete detail and rejects leaked or malformed fields", () => {
		const detail = {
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
					unitPriceCents: 1200,
					totalCents: 2400,
					sortOrder: 0,
				},
			],
			claims: [
				{
					itemId: "item_1",
					memberId: "member_1",
					createdAt: "2026-12-05T10:01:00.000Z",
				},
			],
			paymentShares: [{ memberId: "member_1", amountCents: 2400 }],
			taxCents: 0,
			tipCents: 0,
			serviceChargeCents: 0,
			discountCents: 0,
			totalCents: 2400,
			itemsCents: 2400,
			extrasCents: 0,
			computedTotalCents: 2400,
			discrepancyCents: 0,
			reconciles: true,
			paymentSharesTotalCents: 2400,
			paymentSharesReconcile: true,
		};

		expect(v.parse(receiptDetailSchema, detail)).toMatchObject({
			id: "receipt_1",
			viewerMemberId: "member_1",
			totalCents: 2400,
		});
		expect(
			v.safeParse(receiptDetailSchema, {
				...detail,
				imageKey: "receipts/1",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptDetailSchema, { ...detail, items: [] }).success,
		).toBe(true);
		expect(
			v.safeParse(receiptDetailSchema, {
				...detail,
				items: [
					{
						id: "item_1",
						description: "Pasta",
						quantity: 2,
						unitPriceCents: 1200,
						totalCents: -1,
						sortOrder: 0,
					},
				],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptDetailSchema, {
				...detail,
				paymentShares: [{ memberId: "member_1", amountCents: 0 }],
			}).success,
		).toBe(false);
	});
});

describe("receipt update and list contracts", () => {
	const item = {
		description: "Pasta",
		quantity: 1,
		unitPriceCents: 1200,
		totalCents: 1200,
	};

	const summary = {
		id: "receipt_1",
		tripId: "trip_1",
		merchant: "Trattoria",
		purchasedAt: "2026-12-05",
		createdByMemberId: "member_1",
		createdAt: "2026-12-05T10:00:00.000Z",
		updatedAt: "2026-12-05T10:00:00.000Z",
		confirmedAt: null,
		itemCount: 1,
		totalCents: toCents(1200),
		itemsCents: toCents(1200),
		reconciles: true,
	};

	test("parses a draft update and normalizes its optional extras", () => {
		const parsed = v.parse(receiptUpdateInputSchema, {
			receiptId: "receipt_1",
			merchant: "  Trattoria  ",
			items: [item],
			totalCents: 1200,
		});

		expect(parsed.merchant).toBe("Trattoria");
		expect(plain(parsed.taxCents)).toBe(0);
		expect(plain(parsed.discountCents)).toBe(0);
	});

	test("rejects create/list-only fields, empty items, and zero totals", () => {
		expect(
			v.safeParse(receiptUpdateInputSchema, {
				receiptId: "receipt_1",
				tripId: "trip_1",
				items: [item],
				totalCents: 1200,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptUpdateInputSchema, {
				receiptId: "receipt_1",
				items: [],
				totalCents: 1200,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptUpdateInputSchema, {
				receiptId: "receipt_1",
				items: [item],
				totalCents: 0,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptUpdateInputSchema, {
				receiptId: "receipt_1",
				items: [{ ...item, id: "item_1" }],
				totalCents: 1200,
			}).success,
		).toBe(false);
	});

	test("parses list input and a summary response", () => {
		expect(v.parse(receiptListInputSchema, { tripId: "trip_1" })).toEqual({
			tripId: "trip_1",
		});
		expect(v.parse(receiptSummarySchema, summary)).toMatchObject({
			reconciles: true,
			itemCount: 1,
		});

		const list = { tripId: "trip_1", receipts: [summary], truncated: false };
		expect(v.parse(receiptListResponseSchema, list)).toEqual(list);
		expect(
			v.safeParse(receiptListResponseSchema, {
				...list,
				receipts: [{ ...summary, itemCount: -1 }],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptListResponseSchema, { ...list, extra: true }).success,
		).toBe(false);
		expect(
			v.safeParse(receiptSummarySchema, { ...summary, items: [] }).success,
		).toBe(false);
	});
});

describe("trip balance contracts", () => {
	const member = {
		memberId: "member_1",
		displayName: "Ana",
		paidCents: toCents(2200),
		owedCents: toCents(1100),
		netCents: toCents(1100),
	};
	const balance = {
		tripId: "trip_1",
		currency: "EUR" as const,
		members: [member],
		transfers: [
			{
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: toCents(1100),
			},
		],
		unclaimedCents: toCents(0),
		totalPaidCents: toCents(2200),
		totalOwedCents: toCents(1100),
		confirmedReceiptCount: 1,
		settlements: [],
		settlementsTruncated: false,
	};

	test("parses a balance and an input trip id", () => {
		expect(v.parse(tripBalanceSchema, balance)).toEqual(balance);
		expect(v.parse(tripBalanceGetInputSchema, { tripId: "trip_1" })).toEqual({
			tripId: "trip_1",
		});
	});

	test("carries settlement history and an explicit truncation flag", () => {
		const withHistory = {
			...balance,
			settlements: [
				{
					id: "settlement_1",
					fromMemberId: "member_2",
					toMemberId: "member_1",
					fromDisplayName: "Bo",
					toDisplayName: "Ana",
					amountCents: toCents(500),
					recordedAt: "2026-12-08T10:00:00.000Z",
					voidedAt: null,
				},
			],
			settlementsTruncated: true,
		};

		expect(v.parse(tripBalanceSchema, withHistory)).toEqual(withHistory);
		expect(
			v.safeParse(tripBalanceSchema, {
				...withHistory,
				settlementsRecorded: true,
			}).success,
		).toBe(false);
	});

	test("rejects malformed amounts and leaked fields", () => {
		expect(
			v.safeParse(tripBalanceSchema, {
				...balance,
				members: [{ ...member, paidCents: -1 }],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripBalanceSchema, {
				...balance,
				transfers: [
					{
						fromMemberId: "member_2",
						toMemberId: "member_1",
						amountCents: 0,
					},
				],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripBalanceSchema, { ...balance, principalId: "p_1" })
				.success,
		).toBe(false);
		expect(
			v.safeParse(tripBalanceGetInputSchema, {
				tripId: "trip_1",
				extra: true,
			}).success,
		).toBe(false);
	});
});

describe("settlement contracts", () => {
	const summary = {
		id: "settlement_1",
		fromMemberId: "member_2",
		toMemberId: "member_1",
		fromDisplayName: "Bo",
		toDisplayName: "Ana",
		amountCents: toCents(1100),
		recordedAt: "2026-12-08T10:00:00.000Z",
		voidedAt: null,
	};

	test("parses record, void, and summary contracts", () => {
		const record = {
			tripId: "trip_1",
			fromMemberId: "member_2",
			toMemberId: "member_1",
			amountCents: toCents(1100),
		};
		expect(v.parse(settlementRecordInputSchema, record)).toEqual(record);
		expect(
			v.parse(settlementVoidInputSchema, { settlementId: "settlement_1" }),
		).toEqual({ settlementId: "settlement_1" });
		expect(v.parse(settlementSummarySchema, summary)).toEqual(summary);
	});

	test("rejects non-positive amounts and leaked or missing fields", () => {
		expect(
			v.safeParse(settlementRecordInputSchema, {
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: 0,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(settlementRecordInputSchema, {
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: -1,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(settlementRecordInputSchema, {
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: 100,
				principalId: "principal_1",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(settlementSummarySchema, {
				...summary,
				principalId: "principal_1",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(settlementSummarySchema, { ...summary, voidedAt: undefined })
				.success,
		).toBe(false);
	});
});

describe("join codes", () => {
	test("generates deterministic codes from an injected source", () => {
		expect(createJoinCode(() => 0)).toBe("AAAAAA");
		expect(createJoinCode(() => 0.999999)).toBe("999999");
		expect(createMemberInviteCode(() => 0)).toBe("AAAAAA");
		expect(createMemberInviteCode(() => 0.999999)).toBe("999999");
	});

	test("falls back to a known character for out-of-range injected values", () => {
		// Injected sources are trusted to stay in [0, 1). Values at or above 1
		// keep the historical fallback of the first alphabet character.
		expect(createJoinCode(() => 1)).toBe("AAAAAA");
		expect(createJoinCode(() => 2)).toBe("AAAAAA");
	});

	test("does not use Math.random by default", () => {
		const originalRandom = Math.random;
		Math.random = () => {
			throw new Error("Math.random must not be used for join codes");
		};

		try {
			expect(createJoinCode()).toHaveLength(JOIN_CODE_LENGTH);
		} finally {
			Math.random = originalRandom;
		}
	});

	test("generates secure default codes from the alphabet", () => {
		const code = createJoinCode();

		expect(code).toHaveLength(JOIN_CODE_LENGTH);
		expect(v.safeParse(joinCodeSchema, code).success).toBe(true);
		for (const character of code) {
			expect(JOIN_CODE_ALPHABET).toContain(character);
		}
	});

	test("rejects ambiguous or malformed codes", () => {
		expect(v.safeParse(joinCodeSchema, "ABC234").success).toBe(true);
		expect(v.safeParse(joinCodeSchema, "abc234").success).toBe(false);
		expect(v.safeParse(joinCodeSchema, "ABCIO3").success).toBe(false);
		expect(v.safeParse(joinCodeSchema, "ABC23").success).toBe(false);
	});
});

describe("currencyCodeSchema", () => {
	test("accepts EUR only", () => {
		expect(v.safeParse(currencyCodeSchema, "EUR").success).toBe(true);
		expect(v.safeParse(currencyCodeSchema, "USD").success).toBe(false);
		expect(v.safeParse(currencyCodeSchema, "GBP").success).toBe(false);
		expect(v.safeParse(currencyCodeSchema, "eur").success).toBe(false);
	});
});

describe("tripCreateInputSchema", () => {
	test("requires an explicit EUR currency and trims the host name", () => {
		const parsed = v.parse(tripCreateInputSchema, {
			name: "  Lisbon trip  ",
			currency: "EUR",
			hostName: "  Ana  ",
		});

		expect(parsed).toEqual({
			name: "Lisbon trip",
			currency: "EUR",
			hostName: "Ana",
		});
	});

	test("rejects a missing or non-EUR currency", () => {
		expect(() =>
			v.parse(tripCreateInputSchema, {
				name: "Lisbon trip",
				hostName: "Ana",
			}),
		).toThrow();
		expect(() =>
			v.parse(tripCreateInputSchema, {
				name: "Lisbon trip",
				currency: "GBP",
				hostName: "Ana",
			}),
		).toThrow(/EUR/);
	});

	test("rejects legacy invite placeholders instead of dropping them", () => {
		expect(() =>
			v.parse(tripCreateInputSchema, {
				name: "Lisbon trip",
				currency: "EUR",
				hostName: "Ana",
				participantNames: ["Bo"],
			}),
		).toThrow();
	});

	test("trims display names", () => {
		expect(v.parse(displayNameSchema, "  Bo ")).toBe("Bo");
		expect(v.safeParse(displayNameSchema, "   ").success).toBe(false);
	});
});

describe("trip join contracts", () => {
	test("normalizes whitespace and lowercase in a join code", () => {
		expect(
			v.parse(tripJoinInputSchema, {
				code: "  abcd23  ",
				displayName: "  Bo  ",
			}),
		).toEqual({ code: "ABCD23", displayName: "Bo" });
	});

	test("rejects ambiguous characters and unknown fields", () => {
		expect(() =>
			v.parse(tripJoinInputSchema, {
				code: "ABC0O2",
				displayName: "Bo",
			}),
		).toThrow();
		expect(() =>
			v.parse(tripJoinInputSchema, {
				code: "ABCD23",
				displayName: "Bo",
				extra: true,
			}),
		).toThrow();
	});

	test("parses a host join-code response with a nullable expiry", () => {
		expect(
			v.parse(tripJoinCodeResponseSchema, {
				code: "ABCD23",
				expiresAt: "2027-01-04T10:00:00.000Z",
			}),
		).toEqual({
			code: "ABCD23",
			expiresAt: "2027-01-04T10:00:00.000Z",
		});
		expect(
			v.parse(tripJoinCodeResponseSchema, {
				code: "ABCD23",
				expiresAt: null,
			}),
		).toEqual({ code: "ABCD23", expiresAt: null });
	});
});

describe("member management contracts", () => {
	const token = "ABCD23";

	test("normalizes a join preview code and parses placeholders", () => {
		expect(v.parse(tripJoinPreviewInputSchema, { code: " abcd23 " })).toEqual({
			code: "ABCD23",
		});
		expect(
			v.parse(tripJoinPreviewResponseSchema, {
				tripName: "Lisbon",
				currency: "EUR",
				placeholders: [{ memberId: "member_1", displayName: "Alice" }],
			}),
		).toMatchObject({
			placeholders: [{ memberId: "member_1", displayName: "Alice" }],
		});
	});

	test("parses recovery candidate lists", () => {
		expect(
			v.parse(tripRecoveryCandidatesInputSchema, { tripId: "trip_1" }),
		).toEqual({ tripId: "trip_1" });
		expect(
			v.parse(tripRecoveryCandidatesResponseSchema, {
				sources: [{ memberId: "member_1", displayName: "Old" }],
				targets: [{ memberId: "member_2", displayName: "New" }],
			}),
		).toMatchObject({ sources: [{ memberId: "member_1" }] });
	});

	test("parses the two join credentials and a link request", () => {
		expect(
			v.parse(tripJoinInputSchema, {
				memberInviteCode: " abcd23 ",
				displayName: "  Bo  ",
			}),
		).toEqual({ memberInviteCode: token, displayName: "Bo" });
		expect(
			v.parse(tripJoinInputSchema, {
				memberInviteCode: token,
			}),
		).toEqual({ memberInviteCode: token });
		expect(
			v.parse(tripJoinInputSchema, {
				code: " abcd23 ",
				linkMemberId: "member_2",
				displayName: "Bo",
			}),
		).toEqual({
			code: "ABCD23",
			linkMemberId: "member_2",
			displayName: "Bo",
		});
	});

	test("requires exactly one credential and links only with a join code", () => {
		expect(() =>
			v.parse(tripJoinInputSchema, {
				code: "ABCD23",
				memberInviteCode: token,
				displayName: "Bo",
			}),
		).toThrow();
		expect(() => v.parse(tripJoinInputSchema, { displayName: "Bo" })).toThrow();
		expect(() =>
			v.parse(tripJoinInputSchema, {
				memberInviteCode: token,
				linkMemberId: "member_2",
				displayName: "Bo",
			}),
		).toThrow();
		expect(() =>
			v.parse(tripJoinInputSchema, {
				code: "ABCD23",
				displayName: "Bo",
				extra: true,
			}),
		).toThrow();
	});

	test("validates invite token shape, placeholder input, and link requests", () => {
		expect(
			v.parse(tripAddMemberInputSchema, {
				tripId: "trip_1",
				displayName: "  Alice  ",
			}),
		).toEqual({ tripId: "trip_1", displayName: "Alice" });
		expect(() =>
			v.parse(tripMemberInviteCreateResponseSchema, {
				code: "short",
				expiresAt: "2027-01-06T10:00:00.000Z",
			}),
		).toThrow();
		expect(
			v.parse(tripMemberInviteCreateResponseSchema, {
				code: token,
				expiresAt: "2027-01-06T10:00:00.000Z",
			}),
		).toEqual({ code: token, expiresAt: "2027-01-06T10:00:00.000Z" });
		expect(
			v.parse(tripMemberLinkRequestSchema, {
				requestId: "link_1",
				placeholderMemberId: "member_2",
				placeholderDisplayName: "Alice",
				requesterMemberId: "member_3",
				requesterDisplayName: "Bob",
				createdAt: "2026-12-07T10:00:00.000Z",
			}),
		).toMatchObject({ requestId: "link_1" });
		expect(
			v.parse(tripResolveMemberLinkRequestInputSchema, {
				tripId: "trip_1",
				requestId: "link_1",
				approve: true,
			}),
		).toEqual({ tripId: "trip_1", requestId: "link_1", approve: true });
		expect(
			v.parse(tripLinkMemberInputSchema, {
				tripId: "trip_1",
				sourceMemberId: "member_2",
				targetMemberId: "member_3",
			}),
		).toMatchObject({ sourceMemberId: "member_2" });
	});

	test("claim assignment requires a target member", () => {
		expect(
			v.parse(itemClaimAssignInputSchema, {
				itemId: "item_1",
				memberId: "member_2",
				claimed: true,
			}),
		).toEqual({
			itemId: "item_1",
			memberId: "member_2",
			claimed: true,
		});
		expect(() =>
			v.parse(itemClaimAssignInputSchema, {
				itemId: "item_1",
				claimed: true,
			}),
		).toThrow();
	});
});

describe("trip read contracts", () => {
	const member = {
		memberId: "member_1",
		displayName: "Ana",
		isHost: true,
		isPlaceholder: false,
	} as const;
	const trip = {
		id: "trip_1",
		name: "Lisbon trip",
		currency: "EUR",
		createdAt: "2026-12-05T10:00:00.000Z",
	} as const;

	test("parses get input and trip/list/detail responses", () => {
		expect(v.parse(tripGetInputSchema, { tripId: "trip_1" })).toEqual({
			tripId: "trip_1",
		});
		expect(
			v.parse(tripDetailSchema, {
				...trip,
				viewerMemberId: member.memberId,
				claimModerationMode: "host_only",
				members: [member],
			}),
		).toEqual({
			...trip,
			viewerMemberId: "member_1",
			claimModerationMode: "host_only",
			members: [member],
		});
		expect(
			v.parse(tripListResponseSchema, {
				trips: [{ ...trip, membership: member }],
			}),
		).toEqual({ trips: [{ ...trip, membership: member }] });
	});

	test("rejects leaked or malformed detail fields", () => {
		expect(
			v.safeParse(tripDetailSchema, {
				...trip,
				viewerMemberId: "member_1",
				claimModerationMode: "host_only",
				members: [member],
				joinCode: "ABC234",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripDetailSchema, {
				...trip,
				viewerMemberId: "member_1",
				claimModerationMode: "host_only",
				members: [],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripDetailSchema, {
				...trip,
				createdAt: "not-a-date",
				viewerMemberId: "member_1",
				claimModerationMode: "host_only",
				members: [member],
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripDetailSchema, {
				...trip,
				viewerMemberId: "member_1",
				claimModerationMode: "creator_only",
				members: [member],
			}).success,
		).toBe(false);
	});
});

describe("trip member rename contract", () => {
	test("trims the display name", () => {
		expect(
			v.parse(tripMemberRenameInputSchema, {
				tripId: "trip_1",
				memberId: "member_1",
				displayName: "  Ana  ",
			}),
		).toEqual({
			tripId: "trip_1",
			memberId: "member_1",
			displayName: "Ana",
		});
		expect(
			v.parse(tripMemberRenameResponseSchema, {
				memberId: "member_1",
				displayName: "Ana",
			}),
		).toEqual({ memberId: "member_1", displayName: "Ana" });
	});

	test("rejects empty names and leaked fields", () => {
		expect(
			v.safeParse(tripMemberRenameInputSchema, {
				tripId: "trip_1",
				memberId: "member_1",
				displayName: "   ",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripMemberRenameInputSchema, {
				tripId: "trip_1",
				memberId: "member_1",
				displayName: "Ana",
				isHost: true,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(tripMemberRenameResponseSchema, {
				memberId: "member_1",
				displayName: "Ana",
				principalId: "p_1",
			}).success,
		).toBe(false);
	});
});

describe("quick split persistence contracts", () => {
	const input = {
		members: [
			{ id: "member_a", name: "Alex" },
			{ id: "member_b", name: "Bo" },
		],
		items: [
			{
				id: "item_1",
				description: "Pizza",
				totalCents: toCents(1200),
				claimantIds: ["member_a", "member_b"],
			},
		],
		taxCents: toCents(100),
		tipCents: toCents(0),
	};

	test("parses a save request with receipt metadata", () => {
		expect(
			v.parse(quickSplitSaveInputSchema, {
				...input,
				title: "  Dinner  ",
				merchant: "  Cafe  ",
				purchasedAt: "2026-12-07",
			}),
		).toMatchObject({
			title: "Dinner",
			merchant: "Cafe",
			purchasedAt: "2026-12-07",
		});
		expect(() =>
			v.parse(quickSplitSaveInputSchema, {
				...input,
				purchasedAt: "not-a-date",
			}),
		).toThrow();
		expect(v.parse(quickSplitSaveInputSchema, input)).toMatchObject({
			members: input.members,
		});
	});

	test("rejects unknown claimants and duplicate ids", () => {
		expect(() =>
			v.parse(quickSplitSaveInputSchema, {
				...input,
				items: [{ ...input.items[0], claimantIds: ["missing"] }],
			}),
		).toThrow();
		expect(() =>
			v.parse(quickSplitSaveInputSchema, {
				...input,
				members: [input.members[0], input.members[0]],
			}),
		).toThrow();
		expect(() =>
			v.parse(quickSplitSaveInputSchema, {
				...input,
				items: [input.items[0], input.items[0]],
			}),
		).toThrow();
	});

	test("requires a non-zero total and parses summaries", () => {
		expect(() =>
			v.parse(quickSplitSaveInputSchema, {
				...input,
				items: [{ ...input.items[0], totalCents: toCents(0) }],
				taxCents: toCents(0),
				tipCents: toCents(0),
			}),
		).toThrow();
		expect(
			v.parse(quickSplitDetailSchema, {
				id: "split_1",
				title: "Dinner",
				currency: "EUR",
				merchant: "Cafe",
				purchasedAt: "2026-12-07",
				createdAt: "2026-12-07T10:00:00.000Z",
				members: [
					{
						id: "member_a",
						name: "Alex",
						itemsCents: toCents(600),
						extrasCents: toCents(50),
						totalCents: toCents(650),
					},
				],
				items: input.items,
				taxCents: toCents(100),
				tipCents: toCents(0),
				unclaimedItemsCents: toCents(0),
				unclaimedExtrasCents: toCents(0),
				totalCents: toCents(1300),
			}),
		).toMatchObject({ merchant: "Cafe" });
		expect(
			v.parse(quickSplitSummarySchema, {
				id: "split_1",
				title: "Dinner",
				currency: "EUR",
				totalCents: toCents(1300),
				participantCount: 2,
				itemCount: 1,
				createdAt: "2026-12-07T10:00:00.000Z",
			}),
		).toMatchObject({ id: "split_1" });
		expect(v.parse(quickSplitListResponseSchema, { splits: [] })).toEqual({
			splits: [],
		});
	});
});
