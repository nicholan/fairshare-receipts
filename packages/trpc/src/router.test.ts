import { describe, expect, test } from "bun:test";
import type {
	ItemClaimModerateResponse,
	ItemClaimSetResponse,
	ReceiptDetail,
	ReceiptListResponse,
	ReceiptPaymentSharesResponse,
	ReceiptReviewDraft,
	ReceiptScanProcessResult,
	ReceiptSummary,
	SettlementSummary,
	TripBalance,
	TripCreateInput,
	TripDetail,
	TripSummary,
} from "@fairshare/shared";
import { toCents } from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import type {
	AppServices,
	BalanceService,
	ClaimService,
	ExtractionService,
	QuickSplitService,
	ReceiptService,
	SettlementService,
	TripService,
} from "./context";
import {
	getRetryAfterSeconds,
	toApiErrorCode,
	toPublicMessage,
} from "./errors";
import { appRouter } from "./router";

const summary: TripSummary = {
	id: "trip_1",
	name: "Lisbon trip",
	currency: "EUR",
	createdAt: "2026-12-05T10:00:00.000Z",
	membership: {
		memberId: "member_1",
		displayName: "Ana",
		isHost: true,
		isPlaceholder: false,
	},
};

const detail: TripDetail = {
	id: "trip_1",
	name: "Lisbon trip",
	currency: "EUR",
	createdAt: "2026-12-05T10:00:00.000Z",
	viewerMemberId: "member_1",
	claimModerationMode: "host_only",
	members: [
		{
			memberId: "member_1",
			displayName: "Ana",
			isHost: true,
			isPlaceholder: false,
		},
	],
};

const caller = { id: "principal_1", kind: "guest" } as const;

const paymentShares: ReceiptPaymentSharesResponse = {
	receiptId: "receipt_1",
	totalCents: toCents(2000),
	shares: [
		{ memberId: "member_1", amountCents: toCents(1200) },
		{ memberId: "member_2", amountCents: toCents(800) },
	],
};

const ownClaim: ItemClaimSetResponse = {
	itemId: "item_1",
	memberId: "member_1",
	claimed: true,
};

const moderation: ItemClaimModerateResponse = {
	itemId: "item_1",
	memberId: "member_2",
	removed: true,
};

const receipt: ReceiptDetail = {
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
			quantity: 1,
			unitPriceCents: toCents(2000),
			totalCents: toCents(2000),
			sortOrder: 0,
		},
	],
	claims: [],
	paymentShares: [{ memberId: "member_1", amountCents: toCents(2000) }],
	taxCents: toCents(0),
	tipCents: toCents(0),
	serviceChargeCents: toCents(0),
	discountCents: toCents(0),
	totalCents: toCents(2000),
	itemsCents: toCents(2000),
	extrasCents: toCents(0),
	computedTotalCents: toCents(2000),
	discrepancyCents: toCents(0),
	reconciles: true,
	paymentSharesTotalCents: toCents(2000),
	paymentSharesReconcile: true,
};

const confirmedReceipt: ReceiptDetail = {
	...receipt,
	confirmedAt: "2026-12-05T10:05:00.000Z",
	canEdit: false,
};

const receiptSummary: ReceiptSummary = {
	id: "receipt_1",
	tripId: "trip_1",
	merchant: "Trattoria",
	purchasedAt: "2026-12-05",
	createdByMemberId: "member_1",
	createdAt: "2026-12-05T10:00:00.000Z",
	updatedAt: "2026-12-05T10:00:00.000Z",
	confirmedAt: null,
	itemCount: 1,
	totalCents: toCents(2000),
	itemsCents: toCents(2000),
	reconciles: true,
};

const receiptList: ReceiptListResponse = {
	tripId: "trip_1",
	receipts: [receiptSummary],
	truncated: false,
};

const tripBalance: TripBalance = {
	tripId: "trip_1",
	currency: "EUR",
	members: [
		{
			memberId: "member_1",
			displayName: "Ana",
			paidCents: toCents(2000),
			owedCents: toCents(2000),
			netCents: toCents(0),
		},
	],
	transfers: [],
	unclaimedCents: toCents(0),
	totalPaidCents: toCents(2000),
	totalOwedCents: toCents(2000),
	confirmedReceiptCount: 1,
	settlements: [],
	settlementsTruncated: false,
};

const settlementSummary: SettlementSummary = {
	id: "settlement_1",
	fromMemberId: "member_2",
	toMemberId: "member_1",
	fromDisplayName: "Bo",
	toDisplayName: "Ana",
	amountCents: toCents(2000),
	recordedAt: "2026-12-08T10:00:00.000Z",
	voidedAt: null,
};

const scanResult: ReceiptScanProcessResult = {
	scanId: "scan_1",
	status: "succeeded",
	observations: {
		version: 1,
		provider: "google_vision",
		providerVersion: "v1",
		model: "DOCUMENT_TEXT_DETECTION",
		text: "Coffee",
		pages: [
			{
				width: 100,
				height: 100,
				blocks: [{ paragraphs: [{ words: [{ text: "Coffee" }] }] }],
			},
		],
	},
	errorCode: null,
};

const reviewDraft: ReceiptReviewDraft = {
	merchant: "Cafe",
	purchasedAt: "2026-12-15",
	currency: "EUR",
	items: [
		{
			description: "Coffee",
			quantity: 1,
			unitPriceCents: toCents(350),
			totalCents: toCents(350),
		},
	],
	taxCents: null,
	tipCents: null,
	serviceChargeCents: null,
	discountCents: null,
	totalCents: toCents(350),
	issues: [],
};

function makeServices(
	overrides: Partial<TripService> = {},
	extra: {
		readonly receipts?: Partial<ReceiptService>;
		readonly claims?: Partial<ClaimService>;
		readonly balance?: Partial<BalanceService>;
		readonly settlement?: Partial<SettlementService>;
		readonly quickSplits?: Partial<QuickSplitService>;
		readonly extraction?: Partial<ExtractionService>;
	} = {},
): AppServices {
	const trips: TripService = {
		create: async () => detail,
		list: async () => ({ trips: [summary] }),
		get: async ({ tripId }) => (tripId === "trip_1" ? detail : null),
		join: async () => ({ ok: true, trip: detail }),
		getJoinPreview: async () => ({
			ok: true,
			preview: {
				tripName: "Lisbon trip",
				currency: "EUR",
				placeholders: [{ memberId: "member_2", displayName: "Alice" }],
			},
		}),
		listRecoveryCandidates: async () => ({
			ok: true,
			candidates: { sources: [], targets: [] },
		}),
		getJoinCode: async () => ({
			ok: true,
			joinCode: { code: "ABCD23", expiresAt: null },
		}),
		rotateJoinCode: async () => ({
			ok: true,
			joinCode: { code: "WXYZ45", expiresAt: "2027-01-04T10:00:00.000Z" },
		}),
		updateClaimModeration: async ({ tripId, mode }) => ({
			ok: true,
			setting: { tripId, mode },
		}),
		renameMember: async ({ memberId, displayName }) => ({
			ok: true,
			member: { memberId, displayName },
		}),
		addMember: async ({ displayName }) => ({
			ok: true,
			member: {
				memberId: "member_2",
				displayName,
				isHost: false,
				isPlaceholder: true,
			},
		}),
		createMemberInvite: async () => ({
			ok: true,
			invite: { code: "ABCD23", expiresAt: "2027-01-06T10:00:00.000Z" },
		}),
		listMemberLinkRequests: async () => ({ ok: true, list: { requests: [] } }),
		linkMember: async ({ sourceMemberId, targetMemberId }) => ({
			ok: true,
			link: { sourceMemberId, targetMemberId },
		}),
		resolveMemberLinkRequest: async ({ requestId }) => ({
			ok: true,
			resolution: { requestId, status: "approved" },
		}),
		...overrides,
	};
	const receipts: ReceiptService = {
		create: async () => ({ ok: true, receipt }),
		get: async ({ receiptId }) => (receiptId === "receipt_1" ? receipt : null),
		list: async ({ tripId }) => (tripId === "trip_1" ? receiptList : null),
		update: async () => ({ ok: true, receipt }),
		confirm: async () => ({ ok: true, receipt: confirmedReceipt }),
		setPaymentShares: async () => ({ ok: true, paymentShares }),
		...extra.receipts,
	};
	const claims: ClaimService = {
		setOwn: async () => ({ ok: true, claim: ownClaim }),
		assign: async () => ({ ok: true, claim: ownClaim }),
		moderate: async () => ({ ok: true, moderation }),
		...extra.claims,
	};
	const balance: BalanceService = {
		getTrip: async ({ tripId }) => (tripId === "trip_1" ? tripBalance : null),
		...extra.balance,
	};
	const settlement: SettlementService = {
		record: async () => ({ ok: true, settlement: settlementSummary }),
		void: async () => ({ ok: true, settlement: settlementSummary }),
		...extra.settlement,
	};
	const quickSplits: QuickSplitService = {
		save: async (input) => ({
			ok: true,
			split: {
				id: "split_1",
				title: input.title ?? input.items[0]?.description ?? "Quick split",
				currency: "EUR",
				totalCents: toCents(0),
				participantCount: input.members.length,
				itemCount: input.items.length,
				createdAt: "2026-12-07T10:00:00.000Z",
			},
		}),
		list: async () => ({ splits: [] }),
		get: async () => ({ ok: false, reason: "not_found" }),
		...extra.quickSplits,
	};
	const extraction: ExtractionService = {
		process: async () => ({ ok: true, result: scanResult }),
		parse: async () => ({
			ok: true,
			result: { scanId: "scan_1", draft: reviewDraft },
		}),
		...extra.extraction,
	};
	return {
		trips,
		receipts,
		extraction,
		claims,
		balance,
		settlement,
		quickSplits,
	};
}

function makeCaller(
	auth: typeof caller | null = caller,
	services: AppServices = makeServices(),
) {
	return appRouter.createCaller({ caller: auth, services });
}

describe("trip procedures", () => {
	test("requires a local session", async () => {
		await expect(makeCaller(null).trip.list()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
	});

	test("lists the caller's trips", async () => {
		await expect(makeCaller().trip.list()).resolves.toEqual({
			trips: [summary],
		});
	});

	test("creates a trip with a trimmed display name", async () => {
		const received: TripCreateInput[] = [];
		const services = makeServices({
			create: async (input) => {
				received.push(input);
				return detail;
			},
		});

		await expect(
			makeCaller(caller, services).trip.create({
				name: "  Lisbon trip  ",
				currency: "EUR",
				hostName: "  Ana  ",
			}),
		).resolves.toEqual(detail);

		expect(received).toEqual([
			{
				name: "Lisbon trip",
				currency: "EUR",
				hostName: "Ana",
			},
		]);
	});

	test("rejects legacy invite placeholders instead of passing them through", async () => {
		await expect(
			makeCaller().trip.create({
				name: "Lisbon trip",
				currency: "EUR",
				hostName: "Ana",
				participantNames: ["Bo"],
			} as unknown as TripCreateInput),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	test("treats a missing or inaccessible trip as not found", async () => {
		await expect(
			makeCaller().trip.get({ tripId: "trip_missing" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("returns the detail for an accessible trip", async () => {
		await expect(makeCaller().trip.get({ tripId: "trip_1" })).resolves.toEqual(
			detail,
		);
	});

	test("joins with a normalized code and returns the detail", async () => {
		const received: unknown[] = [];
		const services = makeServices({
			join: async (input) => {
				received.push(input);
				return { ok: true, trip: detail };
			},
		});

		await expect(
			makeCaller(caller, services).trip.join({
				code: " abcd23 ",
				displayName: "  Bo  ",
			}),
		).resolves.toEqual(detail);
		expect(received).toEqual([{ code: "ABCD23", displayName: "Bo" }]);
	});

	test("maps a join rate limit to TOO_MANY_REQUESTS with retry metadata", async () => {
		const services = makeServices({
			join: async () => ({
				ok: false,
				reason: "rate_limited",
				retryAfterSeconds: 42,
			}),
		});

		await expect(
			makeCaller(caller, services).trip.join({
				code: "ABCD23",
				displayName: "Bo",
			}),
		).rejects.toMatchObject({
			code: "TOO_MANY_REQUESTS",
			cause: { retryAfterSeconds: 42 },
		});
	});

	test("maps a missing join code to NOT_FOUND", async () => {
		const services = makeServices({
			join: async () => ({ ok: false, reason: "invalid_code" }),
		});

		await expect(
			makeCaller(caller, services).trip.join({
				code: "ABCD23",
				displayName: "Bo",
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("maps host-only join-code access to FORBIDDEN", async () => {
		const services = makeServices({
			getJoinCode: async () => ({ ok: false, reason: "forbidden" }),
		});

		await expect(
			makeCaller(caller, services).trip.getJoinCode({ tripId: "trip_1" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	test("rejects a response that violates the shared DTO", async () => {
		const services = makeServices({
			get: async () =>
				({ ...detail, joinCode: "ABC234" }) as unknown as TripDetail,
		});

		await expect(
			makeCaller(caller, services).trip.get({ tripId: "trip_1" }),
		).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
	});
});

describe("trip claim moderation setting", () => {
	test("updates the setting for a host", async () => {
		const received: unknown[] = [];
		const services = makeServices({
			updateClaimModeration: async (input) => {
				received.push(input);
				return {
					ok: true,
					setting: { tripId: input.tripId, mode: input.mode },
				};
			},
		});

		await expect(
			makeCaller(caller, services).trip.updateClaimModeration({
				tripId: "trip_1",
				mode: "host_and_receipt_creator",
			}),
		).resolves.toEqual({
			tripId: "trip_1",
			mode: "host_and_receipt_creator",
		});
		expect(received).toEqual([
			{ tripId: "trip_1", mode: "host_and_receipt_creator" },
		]);
	});

	test("maps forbidden and missing-trip results", async () => {
		const forbidden = makeServices({
			updateClaimModeration: async () => ({
				ok: false,
				reason: "forbidden",
			}),
		});
		const missing = makeServices({
			updateClaimModeration: async () => ({
				ok: false,
				reason: "not_found",
			}),
		});

		await expect(
			makeCaller(caller, forbidden).trip.updateClaimModeration({
				tripId: "trip_1",
				mode: "host_only",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			makeCaller(caller, missing).trip.updateClaimModeration({
				tripId: "trip_1",
				mode: "host_only",
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("receipt procedures", () => {
	test("creates a draft and passes the validated input", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				receipts: {
					create: async (input) => {
						received.push(input);
						return { ok: true, receipt };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).receipt.create({
				tripId: "trip_1",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				totalCents: 2000,
			}),
		).resolves.toEqual(receipt);
		expect(received).toEqual([
			{
				tripId: "trip_1",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				taxCents: 0,
				tipCents: 0,
				serviceChargeCents: 0,
				discountCents: 0,
				totalCents: 2000,
			},
		]);
	});

	test("maps create and get failures", async () => {
		const missingTrip = makeServices(
			{},
			{
				receipts: { create: async () => ({ ok: false, reason: "not_found" }) },
			},
		);
		const invalidAmounts = makeServices(
			{},
			{
				receipts: {
					create: async () => ({ ok: false, reason: "invalid_amounts" }),
				},
			},
		);

		await expect(
			makeCaller(caller, missingTrip).receipt.create({
				tripId: "trip_1",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				totalCents: 2000,
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(
			makeCaller(caller, invalidAmounts).receipt.create({
				tripId: "trip_1",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				totalCents: 2000,
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			makeCaller().receipt.get({ receiptId: "receipt_1" }),
		).resolves.toEqual(receipt);
		await expect(
			makeCaller().receipt.get({ receiptId: "missing_receipt" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("maps scan attachment conflicts and missing scans", async () => {
		const input = {
			tripId: "trip_1",
			scanId: "scan_1",
			items: [
				{
					description: "Pasta",
					quantity: 1,
					unitPriceCents: 2000,
					totalCents: 2000,
				},
			],
			totalCents: 2000,
		};
		const conflict = makeServices(
			{},
			{
				receipts: { create: async () => ({ ok: false, reason: "conflict" }) },
			},
		);
		await expect(
			makeCaller(caller, conflict).receipt.create(input),
		).rejects.toMatchObject({ code: "CONFLICT" });

		const missing = makeServices(
			{},
			{
				receipts: { create: async () => ({ ok: false, reason: "not_found" }) },
			},
		);
		await expect(
			makeCaller(caller, missing).receipt.create(input),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("confirms a reconciled receipt", async () => {
		await expect(
			makeCaller().receipt.confirm({ receiptId: "receipt_1" }),
		).resolves.toEqual(confirmedReceipt);
	});

	const failures = [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
		["amount_mismatch", "CONFLICT"],
		["reconciliation_mismatch", "CONFLICT"],
	] as const;

	for (const [reason, code] of failures) {
		test(`maps confirmation ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{ receipts: { confirm: async () => ({ ok: false, reason }) } },
			);

			await expect(
				makeCaller(caller, services).receipt.confirm({
					receiptId: "receipt_1",
				}),
			).rejects.toMatchObject({ code });
		});
	}
});

describe("receipt list procedure", () => {
	test("returns the trip's receipt summaries", async () => {
		await expect(
			makeCaller().receipt.list({ tripId: "trip_1" }),
		).resolves.toEqual(receiptList);
	});

	test("maps a missing trip to NOT_FOUND", async () => {
		await expect(
			makeCaller().receipt.list({ tripId: "missing_trip" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("receipt update procedure", () => {
	test("passes the validated draft to the service", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				receipts: {
					update: async (input) => {
						received.push(input);
						return { ok: true, receipt };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).receipt.update({
				receiptId: "receipt_1",
				merchant: "  Trattoria  ",
				purchasedAt: "2026-12-05",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				totalCents: 2000,
			}),
		).resolves.toEqual(receipt);
		expect(received).toEqual([
			{
				receiptId: "receipt_1",
				merchant: "Trattoria",
				purchasedAt: "2026-12-05",
				items: [
					{
						description: "Pasta",
						quantity: 1,
						unitPriceCents: 2000,
						totalCents: 2000,
					},
				],
				taxCents: 0,
				tipCents: 0,
				serviceChargeCents: 0,
				discountCents: 0,
				totalCents: 2000,
			},
		]);
	});

	const failures = [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
		["invalid_amounts", "BAD_REQUEST"],
		["receipt_confirmed", "CONFLICT"],
		["conflict", "CONFLICT"],
	] as const;

	for (const [reason, code] of failures) {
		test(`maps update ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{ receipts: { update: async () => ({ ok: false, reason }) } },
			);

			await expect(
				makeCaller(caller, services).receipt.update({
					receiptId: "receipt_1",
					items: [
						{
							description: "Pasta",
							quantity: 1,
							unitPriceCents: 2000,
							totalCents: 2000,
						},
					],
					totalCents: 2000,
				}),
			).rejects.toMatchObject({ code });
		});
	}
});

describe("receipt payment-share procedure", () => {
	test("passes the validated set to the service", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				receipts: {
					setPaymentShares: async (input) => {
						received.push(input);
						return { ok: true, paymentShares };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).receipt.setPaymentShares({
				receiptId: "receipt_1",
				shares: [
					{ memberId: "member_1", amountCents: 1200 },
					{ memberId: "member_2", amountCents: 800 },
				],
			}),
		).resolves.toEqual(paymentShares);
		expect(received).toEqual([
			{
				receiptId: "receipt_1",
				shares: [
					{ memberId: "member_1", amountCents: 1200 },
					{ memberId: "member_2", amountCents: 800 },
				],
			},
		]);
	});

	const failures = [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
		["receipt_confirmed", "CONFLICT"],
		["invalid_member", "BAD_REQUEST"],
		["amount_mismatch", "CONFLICT"],
	] as const;

	for (const [reason, code] of failures) {
		test(`maps ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{
					receipts: {
						setPaymentShares: async () => ({ ok: false, reason }),
					},
				},
			);

			await expect(
				makeCaller(caller, services).receipt.setPaymentShares({
					receiptId: "receipt_1",
					shares: [{ memberId: "member_1", amountCents: 2000 }],
				}),
			).rejects.toMatchObject({ code });
		});
	}
});

describe("claim procedures", () => {
	test("sets the caller's own claim", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				claims: {
					setOwn: async (input) => {
						received.push(input);
						return { ok: true, claim: ownClaim };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).claim.setOwn({
				itemId: "item_1",
				claimed: true,
			}),
		).resolves.toEqual(ownClaim);
		expect(received).toEqual([{ itemId: "item_1", claimed: true }]);
	});

	test("moderates another member's claim", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				claims: {
					moderate: async (input) => {
						received.push(input);
						return { ok: true, moderation };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).claim.moderate({
				itemId: "item_1",
				memberId: "member_2",
			}),
		).resolves.toEqual(moderation);
		expect(received).toEqual([{ itemId: "item_1", memberId: "member_2" }]);
	});

	const setFailures = [
		["not_found", "NOT_FOUND"],
		["receipt_not_confirmed", "CONFLICT"],
	] as const;

	for (const [reason, code] of setFailures) {
		test(`maps self-claim ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{
					claims: {
						setOwn: async () => ({ ok: false, reason }),
					},
				},
			);

			await expect(
				makeCaller(caller, services).claim.setOwn({
					itemId: "item_1",
					claimed: true,
				}),
			).rejects.toMatchObject({ code });
		});
	}

	const moderateFailures = [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
		["invalid_member", "BAD_REQUEST"],
		["receipt_not_confirmed", "CONFLICT"],
	] as const;

	for (const [reason, code] of moderateFailures) {
		test(`maps moderation ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{
					claims: {
						moderate: async () => ({ ok: false, reason }),
					},
				},
			);

			await expect(
				makeCaller(caller, services).claim.moderate({
					itemId: "item_1",
					memberId: "member_2",
				}),
			).rejects.toMatchObject({ code });
		});
	}
});

describe("settlement procedures", () => {
	test("records a payment for the selected pair", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				settlement: {
					record: async (input) => {
						received.push(input);
						return { ok: true, settlement: settlementSummary };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).settlement.record({
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: 2000,
			}),
		).resolves.toEqual(settlementSummary);
		expect(received).toEqual([
			{
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: 2000,
			},
		]);
	});

	test("rejects a non-positive amount before calling the service", async () => {
		let called = false;
		const services = makeServices(
			{},
			{
				settlement: {
					record: async () => {
						called = true;
						return { ok: true, settlement: settlementSummary };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).settlement.record({
				tripId: "trip_1",
				fromMemberId: "member_2",
				toMemberId: "member_1",
				amountCents: 0,
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(called).toBe(false);
	});

	const recordFailures = [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
		["invalid_member", "BAD_REQUEST"],
		["same_principal", "BAD_REQUEST"],
		["amount_exceeds_balance", "BAD_REQUEST"],
	] as const;

	for (const [reason, code] of recordFailures) {
		test(`maps record ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{
					settlement: {
						record: async () => ({ ok: false, reason }),
					},
				},
			);

			await expect(
				makeCaller(caller, services).settlement.record({
					tripId: "trip_1",
					fromMemberId: "member_2",
					toMemberId: "member_1",
					amountCents: 2000,
				}),
			).rejects.toMatchObject({ code });
		});
	}

	test("voids a settlement", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				settlement: {
					void: async (input) => {
						received.push(input);
						return { ok: true, settlement: settlementSummary };
					},
				},
			},
		);

		await expect(
			makeCaller(caller, services).settlement.void({
				settlementId: "settlement_1",
			}),
		).resolves.toEqual(settlementSummary);
		expect(received).toEqual([{ settlementId: "settlement_1" }]);
	});

	for (const [reason, code] of [
		["not_found", "NOT_FOUND"],
		["forbidden", "FORBIDDEN"],
	] as const) {
		test(`maps void ${reason} to ${code}`, async () => {
			const services = makeServices(
				{},
				{
					settlement: {
						void: async () => ({ ok: false, reason }),
					},
				},
			);

			await expect(
				makeCaller(caller, services).settlement.void({
					settlementId: "settlement_1",
				}),
			).rejects.toMatchObject({ code });
		});
	}
});

describe("tRPC error vocabulary", () => {
	test("maps tRPC codes to the shared API codes", () => {
		expect(toApiErrorCode("BAD_REQUEST")).toBe("bad_request");
		expect(toApiErrorCode("UNAUTHORIZED")).toBe("unauthorized");
		expect(toApiErrorCode("NOT_FOUND")).toBe("not_found");
		expect(toApiErrorCode("CONFLICT")).toBe("conflict");
		expect(toApiErrorCode("TOO_MANY_REQUESTS")).toBe("rate_limited");
		expect(toApiErrorCode("INTERNAL_SERVER_ERROR")).toBe("internal_error");
		expect(toApiErrorCode("GATEWAY_TIMEOUT")).toBe("internal_error");
	});

	test("reads retry metadata from a TRPCError cause", () => {
		const error = new TRPCError({
			code: "TOO_MANY_REQUESTS",
			cause: { retryAfterSeconds: 30 },
		});
		expect(getRetryAfterSeconds(error)).toBe(30);
		expect(
			getRetryAfterSeconds(
				new TRPCError({
					code: "BAD_REQUEST",
					cause: { retryAfterSeconds: 0 },
				}),
			),
		).toBeUndefined();
	});

	test("never exposes internal or validation details", () => {
		expect(toPublicMessage("internal_error", "D1_ERROR: secret SQL")).toBe(
			"Internal server error",
		);
		expect(toPublicMessage("bad_request", "Expected string")).toBe(
			"Request is invalid",
		);
		expect(toPublicMessage("not_found", "Trip not found")).toBe(
			"Trip not found",
		);
	});
});

/**
 * Compile-time checks for client inference across the package boundary. These
 * are never executed; `tsc` fails if either `@ts-expect-error` becomes unused.
 */
type TestCaller = ReturnType<typeof appRouter.createCaller>;

function compileTimeChecks(testCaller: TestCaller): void {
	// @ts-expect-error unknown procedure
	void testCaller.trip.remove;
	// @ts-expect-error tripId must be a string
	void testCaller.trip.get({ tripId: 123 });
}

void compileTimeChecks;

describe("balance procedure", () => {
	test("returns a trip's balances", async () => {
		await expect(
			makeCaller().balance.getTrip({ tripId: "trip_1" }),
		).resolves.toEqual(tripBalance);
	});

	test("maps a missing trip to NOT_FOUND", async () => {
		await expect(
			makeCaller().balance.getTrip({ tripId: "missing_trip" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("trip member rename procedure", () => {
	test("returns the renamed member", async () => {
		const received: unknown[] = [];
		const services = makeServices({
			renameMember: async (input) => {
				received.push(input);
				return {
					ok: true,
					member: {
						memberId: input.memberId,
						displayName: input.displayName,
					},
				};
			},
		});

		await expect(
			makeCaller(caller, services).trip.renameMember({
				tripId: "trip_1",
				memberId: "member_1",
				displayName: "  Ana  ",
			}),
		).resolves.toEqual({ memberId: "member_1", displayName: "Ana" });
		expect(received).toEqual([
			{
				tripId: "trip_1",
				memberId: "member_1",
				displayName: "Ana",
			},
		]);
	});

	test("maps forbidden and not-found failures", async () => {
		const forbidden = makeServices({
			renameMember: async () => ({ ok: false, reason: "forbidden" }),
		});
		const missing = makeServices({
			renameMember: async () => ({ ok: false, reason: "not_found" }),
		});

		await expect(
			makeCaller(caller, forbidden).trip.renameMember({
				tripId: "trip_1",
				memberId: "member_2",
				displayName: "Guest",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			makeCaller(caller, missing).trip.renameMember({
				tripId: "trip_1",
				memberId: "missing",
				displayName: "Guest",
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("member management procedures", () => {
	test("adds a placeholder and maps the limit", async () => {
		const added = await makeCaller().trip.addMember({
			tripId: "trip_1",
			displayName: "  Alice  ",
		});
		expect(added).toEqual({
			memberId: "member_2",
			displayName: "Alice",
			isHost: false,
			isPlaceholder: true,
		});

		const limited = makeServices({
			addMember: async () => ({ ok: false, reason: "limit_reached" }),
		});
		await expect(
			makeCaller(caller, limited).trip.addMember({
				tripId: "trip_1",
				displayName: "Alice",
			}),
		).rejects.toMatchObject({ code: "CONFLICT" });

		const forbidden = makeServices({
			addMember: async () => ({ ok: false, reason: "forbidden" }),
		});
		await expect(
			makeCaller(caller, forbidden).trip.addMember({
				tripId: "trip_1",
				displayName: "Alice",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	test("creates an invite and maps invalid members", async () => {
		await expect(
			makeCaller().trip.createMemberInvite({
				tripId: "trip_1",
				memberId: "member_2",
			}),
		).resolves.toMatchObject({ code: "ABCD23" });

		const invalid = makeServices({
			createMemberInvite: async () => ({
				ok: false,
				reason: "invalid_member",
			}),
		});
		await expect(
			makeCaller(caller, invalid).trip.createMemberInvite({
				tripId: "trip_1",
				memberId: "member_1",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	test("lists and resolves link requests", async () => {
		await expect(
			makeCaller().trip.listMemberLinkRequests({ tripId: "trip_1" }),
		).resolves.toEqual({ requests: [] });

		const resolved = makeServices({
			resolveMemberLinkRequest: async ({ requestId }) => ({
				ok: true,
				resolution: { requestId, status: "denied" },
			}),
		});
		await expect(
			makeCaller(caller, resolved).trip.resolveMemberLinkRequest({
				tripId: "trip_1",
				requestId: "link_1",
				approve: false,
			}),
		).resolves.toEqual({ requestId: "link_1", status: "denied" });

		const conflict = makeServices({
			resolveMemberLinkRequest: async () => ({
				ok: false,
				reason: "conflict",
			}),
		});
		await expect(
			makeCaller(caller, conflict).trip.resolveMemberLinkRequest({
				tripId: "trip_1",
				requestId: "link_1",
				approve: true,
			}),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});

	test("links a member and maps invalid sources", async () => {
		await expect(
			makeCaller().trip.linkMember({
				tripId: "trip_1",
				sourceMemberId: "member_2",
				targetMemberId: "member_3",
			}),
		).resolves.toEqual({
			sourceMemberId: "member_2",
			targetMemberId: "member_3",
		});

		const invalid = makeServices({
			linkMember: async () => ({ ok: false, reason: "invalid_member" }),
		});
		await expect(
			makeCaller(caller, invalid).trip.linkMember({
				tripId: "trip_1",
				sourceMemberId: "member_1",
				targetMemberId: "member_3",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	test("passes invite and link-request join credentials through validation", async () => {
		const received: unknown[] = [];
		const services = makeServices({
			join: async (input) => {
				received.push(input);
				return { ok: true, trip: detail };
			},
		});

		await expect(
			makeCaller(caller, services).trip.join({
				memberInviteCode: "ABCD23",
			}),
		).resolves.toEqual(detail);
		await expect(
			makeCaller(caller, services).trip.join({
				code: " abcd23 ",
				displayName: "Bob",
				linkMemberId: "member_2",
			}),
		).resolves.toEqual(detail);
		expect(received).toEqual([
			{ memberInviteCode: "ABCD23" },
			{
				code: "ABCD23",
				displayName: "Bob",
				linkMemberId: "member_2",
			},
		]);
	});

	test("assigns a claim and maps authorization failures", async () => {
		await expect(
			makeCaller().claim.assign({
				itemId: "item_1",
				memberId: "member_1",
				claimed: true,
			}),
		).resolves.toEqual(ownClaim);

		const forbidden = makeServices(
			{},
			{ claims: { assign: async () => ({ ok: false, reason: "forbidden" }) } },
		);
		await expect(
			makeCaller(caller, forbidden).claim.assign({
				itemId: "item_1",
				memberId: "member_1",
				claimed: true,
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });

		const unconfirmed = makeServices(
			{},
			{
				claims: {
					assign: async () => ({ ok: false, reason: "receipt_not_confirmed" }),
				},
			},
		);
		await expect(
			makeCaller(caller, unconfirmed).claim.assign({
				itemId: "item_1",
				memberId: "member_1",
				claimed: true,
			}),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});
});

describe("quick split procedures", () => {
	test("saves a validated split and lists history", async () => {
		const saved = await makeCaller().quickSplit.save({
			members: [{ id: "member_a", name: "Alex" }],
			items: [
				{
					id: "item_1",
					description: "Pizza",
					totalCents: toCents(1200),
					claimantIds: ["member_a"],
				},
			],
			taxCents: toCents(0),
			tipCents: toCents(0),
		});
		expect(saved).toMatchObject({
			id: "split_1",
			title: "Pizza",
			participantCount: 1,
			itemCount: 1,
		});
		await expect(makeCaller().quickSplit.list()).resolves.toEqual({
			splits: [],
		});
		await expect(
			makeCaller().quickSplit.get({ splitId: "missing" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("maps invalid and empty saves to bad requests", async () => {
		const invalid = makeServices(
			{},
			{
				quickSplits: {
					save: async () => ({ ok: false, reason: "invalid" }),
				},
			},
		);
		await expect(
			makeCaller(caller, invalid).quickSplit.save({
				members: [{ id: "member_a", name: "Alex" }],
				items: [
					{
						id: "item_1",
						description: "Pizza",
						totalCents: toCents(1200),
						claimantIds: ["member_a"],
					},
				],
				taxCents: toCents(0),
				tipCents: toCents(0),
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });

		const empty = makeServices(
			{},
			{
				quickSplits: {
					save: async () => ({ ok: false, reason: "empty" }),
				},
			},
		);
		await expect(
			makeCaller(caller, empty).quickSplit.save({
				members: [{ id: "member_a", name: "Alex" }],
				items: [
					{
						id: "item_1",
						description: "Pizza",
						totalCents: toCents(0),
						claimantIds: ["member_a"],
					},
				],
				taxCents: toCents(0),
				tipCents: toCents(0),
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});
});

describe("join preview and recovery procedures", () => {
	test("returns a normalized join preview", async () => {
		const received: unknown[] = [];
		const services = makeServices({
			getJoinPreview: async (input) => {
				received.push(input);
				return {
					ok: true,
					preview: {
						tripName: "Lisbon trip",
						currency: "EUR",
						placeholders: [{ memberId: "member_2", displayName: "Alice" }],
					},
				};
			},
		});

		await expect(
			makeCaller(caller, services).trip.getJoinPreview({ code: " abcd23 " }),
		).resolves.toMatchObject({
			tripName: "Lisbon trip",
			placeholders: [{ memberId: "member_2" }],
		});
		expect(received).toEqual([{ code: "ABCD23" }]);
	});

	test("maps preview failures and rate limits", async () => {
		const invalid = makeServices({
			getJoinPreview: async () => ({ ok: false, reason: "invalid_code" }),
		});
		await expect(
			makeCaller(caller, invalid).trip.getJoinPreview({ code: "ABCD23" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		const limited = makeServices({
			getJoinPreview: async () => ({
				ok: false,
				reason: "rate_limited",
				retryAfterSeconds: 30,
			}),
		});
		await expect(
			makeCaller(caller, limited).trip.getJoinPreview({ code: "ABCD23" }),
		).rejects.toMatchObject({
			code: "TOO_MANY_REQUESTS",
			cause: { retryAfterSeconds: 30 },
		});
	});

	test("lists recovery candidates and rejects non-hosts", async () => {
		const services = makeServices({
			listRecoveryCandidates: async () => ({
				ok: true,
				candidates: {
					sources: [{ memberId: "member_2", displayName: "Guest" }],
					targets: [{ memberId: "member_3", displayName: "New" }],
				},
			}),
		});
		await expect(
			makeCaller(caller, services).trip.listRecoveryCandidates({
				tripId: "trip_1",
			}),
		).resolves.toEqual({
			sources: [{ memberId: "member_2", displayName: "Guest" }],
			targets: [{ memberId: "member_3", displayName: "New" }],
		});

		const forbidden = makeServices({
			listRecoveryCandidates: async () => ({
				ok: false,
				reason: "forbidden",
			}),
		});
		await expect(
			makeCaller(caller, forbidden).trip.listRecoveryCandidates({
				tripId: "trip_1",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});
});

describe("scan procedures", () => {
	test("processes a scan and maps scan failures", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				extraction: {
					process: async (input) => {
						received.push(input);
						return { ok: true, result: scanResult };
					},
				},
			},
		);
		await expect(
			makeCaller(caller, services).scan.process({ scanId: "scan_1" }),
		).resolves.toEqual(scanResult);
		expect(received).toEqual([{ scanId: "scan_1" }]);

		const missing = makeServices(
			{},
			{
				extraction: {
					process: async () => ({ ok: false, reason: "not_found" }),
				},
			},
		);
		await expect(
			makeCaller(caller, missing).scan.process({ scanId: "scan_1" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		const conflict = makeServices(
			{},
			{
				extraction: {
					process: async () => ({ ok: false, reason: "conflict" }),
				},
			},
		);
		await expect(
			makeCaller(caller, conflict).scan.process({ scanId: "scan_1" }),
		).rejects.toMatchObject({ code: "CONFLICT" });

		const limited = makeServices(
			{},
			{
				extraction: {
					process: async () => ({
						ok: false,
						reason: "rate_limited",
						retryAfterSeconds: 42,
					}),
				},
			},
		);
		await expect(
			makeCaller(caller, limited).scan.process({ scanId: "scan_1" }),
		).rejects.toMatchObject({
			code: "TOO_MANY_REQUESTS",
			cause: { retryAfterSeconds: 42 },
		});
	});

	test("returns a failed scan result without throwing", async () => {
		const services = makeServices(
			{},
			{
				extraction: {
					process: async () => ({
						ok: true,
						result: {
							scanId: "scan_1",
							status: "failed",
							observations: null,
							errorCode: "no_text",
						},
					}),
				},
			},
		);
		await expect(
			makeCaller(caller, services).scan.process({ scanId: "scan_1" }),
		).resolves.toEqual({
			scanId: "scan_1",
			status: "failed",
			observations: null,
			errorCode: "no_text",
		});
	});

	test("parses a stored scan and maps parse failures", async () => {
		const received: unknown[] = [];
		const services = makeServices(
			{},
			{
				extraction: {
					parse: async (input) => {
						received.push(input);
						return {
							ok: true,
							result: { scanId: "scan_1", draft: reviewDraft },
						};
					},
				},
			},
		);
		await expect(
			makeCaller(caller, services).scan.parse({ scanId: "scan_1" }),
		).resolves.toEqual({ scanId: "scan_1", draft: reviewDraft });
		expect(received).toEqual([{ scanId: "scan_1" }]);

		const notFound = makeServices(
			{},
			{
				extraction: {
					parse: async () => ({ ok: false, reason: "not_found" }),
				},
			},
		);
		await expect(
			makeCaller(caller, notFound).scan.parse({ scanId: "scan_1" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		const conflict = makeServices(
			{},
			{
				extraction: {
					parse: async () => ({ ok: false, reason: "conflict" }),
				},
			},
		);
		await expect(
			makeCaller(caller, conflict).scan.parse({ scanId: "scan_1" }),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});
});
