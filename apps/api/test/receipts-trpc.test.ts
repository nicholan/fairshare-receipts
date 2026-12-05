import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	type Database,
	receiptItems,
	receipts,
	settlements,
	tripMembers,
} from "@fairshare/db";
import type {
	ReceiptDetail,
	TripDetail,
	TripJoinCodeResponse,
} from "@fairshare/shared";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, test } from "vitest";

import { createTestApp } from "./auth-helpers";
import {
	createSession,
	readSuccess,
	readTrpcError,
	trpcGet,
	trpcPost,
} from "./trpc-helpers";

let ipCounter = 20;

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

function nextId(prefix: string): string {
	return `${prefix}_${crypto.randomUUID()}`;
}

function nextIp(): string {
	ipCounter += 1;
	return `192.0.2.${ipCounter % 200}`;
}

async function createTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	name = "Receipt trip",
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcPost(app, token, "trip.create", {
			name,
			currency: "EUR",
			hostName: "Host",
		}),
	);
}

async function joinTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	hostToken: string,
	tripId: string,
	displayName = "Guest",
): Promise<TripDetail> {
	const joinCode = await readSuccess<TripJoinCodeResponse>(
		await trpcGet(app, hostToken, "trip.getJoinCode", { tripId }),
	);
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{ code: joinCode.code, displayName },
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

const dinnerItem = {
	description: "Dinner",
	quantity: 1,
	unitPriceCents: 2000,
	totalCents: 2000,
};

function createReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	overrides: Record<string, unknown> = {},
): Promise<Response> {
	return trpcPost(app, token, "receipt.create", {
		tripId,
		items: [dinnerItem],
		totalCents: 2000,
		...overrides,
	});
}

function getReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	receiptId: string,
): Promise<Response> {
	return trpcGet(app, token, "receipt.get", { receiptId });
}

function confirmReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	receiptId: string,
): Promise<Response> {
	return trpcPost(app, token, "receipt.confirm", { receiptId });
}

function setShares(
	app: ReturnType<typeof createTestApp>,
	token: string,
	receiptId: string,
	shares: readonly {
		readonly memberId: string;
		readonly amountCents: number;
	}[],
): Promise<Response> {
	return trpcPost(app, token, "receipt.setPaymentShares", {
		receiptId,
		shares,
	});
}

async function seedSettlement(
	db: Database,
	input: {
		readonly tripId: string;
		readonly fromMemberId: string;
		readonly toMemberId: string;
	},
): Promise<void> {
	await db.insert(settlements).values({
		id: nextId("settlement"),
		tripId: input.tripId,
		fromMemberId: input.fromMemberId,
		toMemberId: input.toMemberId,
		amountCents: 100,
		recordedAt: new Date(),
	});
}

function firstItemId(receipt: ReceiptDetail): string {
	const itemId = receipt.items[0]?.id;
	if (itemId === undefined) {
		throw new Error("Expected a receipt item");
	}
	return itemId;
}

describe("receipt create", () => {
	test("persists a reconciling draft with the caller as creator", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		const response = await createReceipt(app, host.token, trip.id, {
			merchant: "  Trattoria  ",
			purchasedAt: "2026-12-05",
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
		});
		expect(response.status).toBe(200);
		const receipt = await readSuccess<ReceiptDetail>(response);

		expect(receipt).toMatchObject({
			tripId: trip.id,
			currency: "EUR",
			merchant: "Trattoria",
			purchasedAt: "2026-12-05",
			viewerMemberId: trip.viewerMemberId,
			createdByMemberId: trip.viewerMemberId,
			confirmedAt: null,
			canEdit: true,
			canModerateClaims: false,
			taxCents: 420,
			tipCents: 300,
			totalCents: 4920,
			itemsCents: 4200,
			extrasCents: 720,
			computedTotalCents: 4920,
			discrepancyCents: 0,
			reconciles: true,
			paymentShares: [],
			paymentSharesTotalCents: 0,
			paymentSharesReconcile: false,
		});
		expect(receipt.items.map((item) => item.description)).toEqual([
			"Pasta",
			"Wine",
		]);
		expect(receipt.items.map((item) => item.sortOrder)).toEqual([0, 1]);
		expect(JSON.stringify(receipt)).not.toContain("imageKey");
		expect(JSON.stringify(receipt)).not.toContain("principalId");

		const [row] = await db
			.select()
			.from(receipts)
			.where(eq(receipts.id, receipt.id));
		expect(row?.createdByMemberId).toBe(trip.viewerMemberId);
		expect(row?.confirmedAt).toBeNull();
		const storedItems = await db
			.select()
			.from(receiptItems)
			.where(eq(receiptItems.receiptId, receipt.id));
		expect(storedItems).toHaveLength(2);
		expect(storedItems.map((item) => item.description).sort()).toEqual([
			"Pasta",
			"Wine",
		]);
	});

	test("allows a mismatch draft but rejects a negative computed total", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		const draft = await createReceipt(app, host.token, trip.id, {
			totalCents: 2200,
		});
		expect(draft.status).toBe(200);
		const receipt = await readSuccess<ReceiptDetail>(draft);
		expect(receipt.reconciles).toBe(false);
		expect(receipt.discrepancyCents).toBe(200);
		expect(receipt.paymentSharesReconcile).toBe(false);

		const negative = await createReceipt(app, host.token, trip.id, {
			items: [{ ...dinnerItem, totalCents: 1000 }],
			discountCents: 1500,
			totalCents: 1000,
		});
		expect(negative.status).toBe(400);
		expect((await readTrpcError(negative)).error.data.apiError?.code).toBe(
			"bad_request",
		);
	});

	test("rejects non-members and invalid input", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);

		expect((await createReceipt(app, outsider.token, trip.id)).status).toBe(
			404,
		);
		expect(
			(
				await createReceipt(app, host.token, trip.id, {
					items: [],
					totalCents: 0,
				})
			).status,
		).toBe(400);
		expect(
			(
				await createReceipt(app, host.token, trip.id, {
					extra: true,
				})
			).status,
		).toBe(400);
	});
});

describe("receipt get", () => {
	test("returns the receipt to active members with viewer capabilities", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);

		const created = await readSuccess<ReceiptDetail>(
			await createReceipt(app, guest.token, trip.id),
		);
		const guestView = await getReceipt(app, guest.token, created.id);
		expect(guestView.status).toBe(200);
		const guestReceipt = await readSuccess<ReceiptDetail>(guestView);
		expect(guestReceipt.viewerMemberId).toBe(guestDetail.viewerMemberId);
		expect(guestReceipt.createdByMemberId).toBe(guestDetail.viewerMemberId);
		expect(guestReceipt.canEdit).toBe(true);

		const hostReceipt = await readSuccess<ReceiptDetail>(
			await getReceipt(app, host.token, created.id),
		);
		expect(hostReceipt.viewerMemberId).toBe(trip.viewerMemberId);
		expect(hostReceipt.canEdit).toBe(true);

		expect((await getReceipt(app, outsider.token, created.id)).status).toBe(
			404,
		);
		expect((await getReceipt(app, guest.token, "missing_receipt")).status).toBe(
			404,
		);
	});

	test("reflects confirmation, creator moderation, and ordinary member capabilities", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const creator = await createSession(app);
		const member = await createSession(app);
		const trip = await createTrip(app, host.token);
		const creatorDetail = await joinTrip(
			app,
			creator.token,
			host.token,
			trip.id,
		);
		const memberDetail = await joinTrip(app, member.token, host.token, trip.id);

		await trpcPost(app, host.token, "trip.updateClaimModeration", {
			tripId: trip.id,
			mode: "host_and_receipt_creator",
		});
		const receipt = await readSuccess<ReceiptDetail>(
			await createReceipt(app, creator.token, trip.id),
		);
		await setShares(app, creator.token, receipt.id, [
			{ memberId: creatorDetail.viewerMemberId, amountCents: 2000 },
		]);
		expect((await confirmReceipt(app, creator.token, receipt.id)).status).toBe(
			200,
		);

		const creatorView = await readSuccess<ReceiptDetail>(
			await getReceipt(app, creator.token, receipt.id),
		);
		expect(creatorView.confirmedAt).not.toBeNull();
		expect(creatorView.canEdit).toBe(false);
		expect(creatorView.canModerateClaims).toBe(true);

		const memberView = await readSuccess<ReceiptDetail>(
			await getReceipt(app, member.token, receipt.id),
		);
		expect(memberView.viewerMemberId).toBe(memberDetail.viewerMemberId);
		expect(memberView.canEdit).toBe(false);
		expect(memberView.canModerateClaims).toBe(false);
	});
});

describe("receipt confirm", () => {
	test("confirms a reconciled receipt with exact shares, then locks edits", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const receipt = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id),
		);

		const beforeConfirmation = await trpcPost(app, host.token, "claim.setOwn", {
			itemId: firstItemId(receipt),
			claimed: true,
		});
		expect(beforeConfirmation.status).toBe(409);

		expect(
			(
				await setShares(app, host.token, receipt.id, [
					{ memberId: trip.viewerMemberId, amountCents: 2000 },
				])
			).status,
		).toBe(200);

		const confirmed = await confirmReceipt(app, host.token, receipt.id);
		expect(confirmed.status).toBe(200);
		const confirmedReceipt = await readSuccess<ReceiptDetail>(confirmed);
		expect(confirmedReceipt.confirmedAt).not.toBeNull();
		expect(confirmedReceipt.canEdit).toBe(false);
		expect(confirmedReceipt.canModerateClaims).toBe(true);

		const [row] = await db
			.select()
			.from(receipts)
			.where(eq(receipts.id, receipt.id));
		expect(row?.confirmedAt).not.toBeNull();

		const again = await confirmReceipt(app, host.token, receipt.id);
		expect(again.status).toBe(200);
		expect((await readSuccess<ReceiptDetail>(again)).confirmedAt).toBe(
			confirmedReceipt.confirmedAt,
		);

		expect(
			(
				await setShares(app, host.token, receipt.id, [
					{ memberId: trip.viewerMemberId, amountCents: 2000 },
				])
			).status,
		).toBe(409);
		const claim = await trpcPost(app, host.token, "claim.setOwn", {
			itemId: firstItemId(receipt),
			claimed: true,
		});
		expect(claim.status).toBe(200);
	});

	test("requires exact shares and a reconciled total", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		const noShares = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id),
		);
		const missingShares = await confirmReceipt(app, host.token, noShares.id);
		expect(missingShares.status).toBe(409);
		expect(
			(await readTrpcError(missingShares)).error.data.apiError?.message,
		).toContain("sum exactly");

		const mismatch = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id, {
				totalCents: 2100,
			}),
		);
		await setShares(app, host.token, mismatch.id, [
			{ memberId: trip.viewerMemberId, amountCents: 2100 },
		]);
		const mismatched = await confirmReceipt(app, host.token, mismatch.id);
		expect(mismatched.status).toBe(409);
		expect(
			(await readTrpcError(mismatched)).error.data.apiError?.message,
		).toContain("add up");
	});

	test("allows only the host or receipt creator to confirm", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinTrip(app, guest.token, host.token, trip.id);

		const receipt = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id),
		);
		await setShares(app, host.token, receipt.id, [
			{ memberId: trip.viewerMemberId, amountCents: 2000 },
		]);

		expect((await confirmReceipt(app, guest.token, receipt.id)).status).toBe(
			403,
		);
		expect((await confirmReceipt(app, outsider.token, receipt.id)).status).toBe(
			404,
		);
	});

	test("rejects confirmation once a settlement exists", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const receipt = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id),
		);
		await setShares(app, host.token, receipt.id, [
			{ memberId: trip.viewerMemberId, amountCents: 2000 },
		]);
		await seedSettlement(db, {
			tripId: trip.id,
			fromMemberId: trip.viewerMemberId,
			toMemberId: guestDetail.viewerMemberId,
		});

		const response = await confirmReceipt(app, host.token, receipt.id);
		expect(response.status).toBe(409);
		expect(
			(await readTrpcError(response)).error.data.apiError?.message,
		).toContain("settlement");
		expect(
			await db
				.select()
				.from(tripMembers)
				.where(eq(tripMembers.tripId, trip.id)),
		).toHaveLength(2);
	});

	test("cannot confirm a receipt with no line items even if the arithmetic matches", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);
		const receiptId = nextId("receipt");

		await db.insert(receipts).values({
			id: receiptId,
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			taxCents: 2000,
			totalCents: 2000,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await setShares(app, host.token, receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 2000 },
		]);

		const response = await confirmReceipt(app, host.token, receiptId);
		expect(response.status).toBe(409);
		expect(
			(await readTrpcError(response)).error.data.apiError?.message,
		).toContain("add up");
	});
});
