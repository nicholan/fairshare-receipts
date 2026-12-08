import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	type Database,
	itemClaimEvents,
	itemClaims,
	principalMerges,
	receiptItems,
	receiptPaymentShares,
	receipts,
	settlements,
	tripMembers,
} from "@fairshare/db";
import type {
	ItemClaimModerateResponse,
	ItemClaimSetResponse,
	ReceiptPaymentSharesResponse,
	TripDetail,
	TripJoinCodeResponse,
} from "@fairshare/shared";
import { and, eq } from "drizzle-orm";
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

const fixedNow = new Date("2026-12-05T10:00:00.000Z");
let ipCounter = 100;

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

function nextId(prefix: string): string {
	return `${prefix}_${crypto.randomUUID()}`;
}

function nextIp(): string {
	ipCounter += 1;
	return `198.51.100.${ipCounter % 200}`;
}

async function createTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	name = "Trip",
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
): Promise<TripDetail> {
	const joinCode = await readSuccess<TripJoinCodeResponse>(
		await trpcGet(app, hostToken, "trip.getJoinCode", { tripId }),
	);
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{ code: joinCode.code, displayName: "Guest" },
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

interface SeededReceipt {
	readonly receiptId: string;
	readonly itemId: string;
}

async function seedReceipt(
	db: Database,
	input: {
		readonly tripId: string;
		readonly createdByMemberId: string | null;
		readonly totalCents: number;
		readonly confirmed: boolean;
	},
): Promise<SeededReceipt> {
	const receiptId = nextId("receipt");
	const itemId = nextId("item");

	await db.insert(receipts).values({
		id: receiptId,
		tripId: input.tripId,
		createdByMemberId: input.createdByMemberId,
		totalCents: input.totalCents,
		confirmedAt: input.confirmed ? fixedNow : null,
		createdAt: fixedNow,
		updatedAt: fixedNow,
	});
	await db.insert(receiptItems).values({
		id: itemId,
		receiptId,
		description: "Dinner",
		quantity: 1,
		unitPriceCents: input.totalCents,
		totalCents: input.totalCents,
		sortOrder: 0,
	});

	return { receiptId, itemId };
}

async function recordSettlement(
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
		recordedAt: fixedNow,
	});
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

function setOwnClaim(
	app: ReturnType<typeof createTestApp>,
	token: string,
	itemId: string,
	claimed: boolean,
): Promise<Response> {
	return trpcPost(app, token, "claim.setOwn", { itemId, claimed });
}

function moderateClaim(
	app: ReturnType<typeof createTestApp>,
	token: string,
	itemId: string,
	memberId: string,
): Promise<Response> {
	return trpcPost(app, token, "claim.moderate", { itemId, memberId });
}

describe("trip claim moderation setting", () => {
	test("defaults to host_only and only a host can change it", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);

		expect(trip.claimModerationMode).toBe("host_only");

		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const updated = await trpcPost(
			app,
			host.token,
			"trip.updateClaimModeration",
			{ tripId: trip.id, mode: "host_and_receipt_creator" },
		);
		expect(updated.status).toBe(200);
		expect(await readSuccess(updated)).toEqual({
			tripId: trip.id,
			mode: "host_and_receipt_creator",
		});

		const guestView = await readSuccess<TripDetail>(
			await trpcGet(app, guest.token, "trip.get", { tripId: trip.id }),
		);
		expect(guestView.claimModerationMode).toBe("host_and_receipt_creator");
		expect(guestDetail.claimModerationMode).toBe("host_only");

		expect(
			(
				await trpcPost(app, guest.token, "trip.updateClaimModeration", {
					tripId: trip.id,
					mode: "host_only",
				})
			).status,
		).toBe(403);
		expect(
			(
				await trpcPost(app, outsider.token, "trip.updateClaimModeration", {
					tripId: trip.id,
					mode: "host_only",
				})
			).status,
		).toBe(404);
	});
});

describe("payment shares", () => {
	test("lets the host replace a single share with a split that sums exactly", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const guestMemberId = guestDetail.viewerMemberId;
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: false,
		});

		const single = await setShares(app, host.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 2000 },
		]);
		expect(single.status).toBe(200);
		expect(
			await readSuccess<ReceiptPaymentSharesResponse>(single),
		).toMatchObject({
			receiptId: seeded.receiptId,
			totalCents: 2000,
			shares: [{ memberId: trip.viewerMemberId, amountCents: 2000 }],
		});

		const split = await setShares(app, host.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 1200 },
			{ memberId: guestMemberId, amountCents: 800 },
		]);
		const splitBody = await readSuccess<ReceiptPaymentSharesResponse>(split);
		expect(splitBody.totalCents).toBe(2000);
		expect(splitBody.shares).toHaveLength(2);
		expect(
			splitBody.shares.reduce((sum, share) => sum + share.amountCents, 0),
		).toBe(2000);

		const rows = await db
			.select()
			.from(receiptPaymentShares)
			.where(eq(receiptPaymentShares.receiptId, seeded.receiptId));
		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.memberId).sort()).toEqual(
			[trip.viewerMemberId, guestMemberId].sort(),
		);
	});

	test("lets the receipt creator replace shares and rejects other members", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const creator = await createSession(app);
		const other = await createSession(app);
		const trip = await createTrip(app, host.token);
		const creatorDetail = await joinTrip(
			app,
			creator.token,
			host.token,
			trip.id,
		);
		const otherDetail = await joinTrip(app, other.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: creatorDetail.viewerMemberId,
			totalCents: 1500,
			confirmed: false,
		});

		const created = await setShares(app, creator.token, seeded.receiptId, [
			{ memberId: creatorDetail.viewerMemberId, amountCents: 1500 },
		]);
		expect(created.status).toBe(200);

		const denied = await setShares(app, other.token, seeded.receiptId, [
			{ memberId: otherDetail.viewerMemberId, amountCents: 1500 },
		]);
		expect(denied.status).toBe(403);
		expect(
			(await db.select().from(receiptPaymentShares)).filter(
				(row) => row.receiptId === seeded.receiptId,
			),
		).toHaveLength(1);
	});

	test("rejects a mismatched sum, an inactive member, and a confirmed receipt", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: false,
		});

		const mismatch = await setShares(app, host.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 1999 },
		]);
		expect(mismatch.status).toBe(409);
		expect(
			(await readTrpcError(mismatch)).error.data.apiError?.message,
		).toContain("sum exactly");

		const activeSplit = await setShares(app, host.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 1200 },
			{ memberId: guestDetail.viewerMemberId, amountCents: 800 },
		]);
		expect(activeSplit.status).toBe(200);

		await db
			.update(tripMembers)
			.set({ removedAt: fixedNow })
			.where(eq(tripMembers.id, guestDetail.viewerMemberId));
		const removedMember = await setShares(app, host.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 1200 },
			{ memberId: guestDetail.viewerMemberId, amountCents: 800 },
		]);
		expect(removedMember.status).toBe(400);

		const confirmed = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});
		expect(
			(
				await setShares(app, host.token, confirmed.receiptId, [
					{ memberId: trip.viewerMemberId, amountCents: 2000 },
				])
			).status,
		).toBe(409);

		const settled = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: false,
		});
		await recordSettlement(db, {
			tripId: trip.id,
			fromMemberId: trip.viewerMemberId,
			toMemberId: guestDetail.viewerMemberId,
		});
		// ADR-0016: a recorded settlement is an applied ledger row and no longer
		// freezes payment-share replacement.
		const settledResponse = await setShares(
			app,
			host.token,
			settled.receiptId,
			[{ memberId: trip.viewerMemberId, amountCents: 2000 }],
		);
		expect(settledResponse.status).toBe(200);
	});

	test("returns the same not-found response to an outsider and for a missing receipt", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 1000,
			confirmed: false,
		});

		const existing = await setShares(app, outsider.token, seeded.receiptId, [
			{ memberId: trip.viewerMemberId, amountCents: 1000 },
		]);
		const missing = await setShares(app, outsider.token, "missing_receipt", [
			{ memberId: trip.viewerMemberId, amountCents: 1000 },
		]);
		expect(existing.status).toBe(404);
		expect(missing.status).toBe(404);
		expect((await readTrpcError(existing)).error.data.apiError).toEqual(
			(await readTrpcError(missing)).error.data.apiError,
		);
	});

	test("rejects zero, duplicate, and extra member fields at the contract", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		for (const shares of [
			[{ memberId: trip.viewerMemberId, amountCents: 0 }],
			[
				{ memberId: trip.viewerMemberId, amountCents: 1 },
				{ memberId: trip.viewerMemberId, amountCents: 2 },
			],
			[
				{
					memberId: trip.viewerMemberId,
					amountCents: 1,
					principalId: "spoofed",
				},
			],
		]) {
			expect(
				(await setShares(app, host.token, "receipt_1", shares)).status,
			).toBe(400);
		}
	});
});

describe("self-service claims", () => {
	test("claims and unclaims only the caller's own row, with idempotent audit events", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});

		const first = await setOwnClaim(app, host.token, seeded.itemId, true);
		expect(first.status).toBe(200);
		expect(await readSuccess<ItemClaimSetResponse>(first)).toEqual({
			itemId: seeded.itemId,
			memberId: trip.viewerMemberId,
			claimed: true,
		});

		await setOwnClaim(app, host.token, seeded.itemId, true);
		expect(await db.select().from(itemClaims)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					itemId: seeded.itemId,
					memberId: trip.viewerMemberId,
				}),
			]),
		);

		const guestClaim = await setOwnClaim(app, guest.token, seeded.itemId, true);
		expect(guestClaim.status).toBe(200);
		expect((await readSuccess<ItemClaimSetResponse>(guestClaim)).memberId).toBe(
			guestDetail.viewerMemberId,
		);

		const unclaim = await setOwnClaim(app, host.token, seeded.itemId, false);
		expect(unclaim.status).toBe(200);
		expect(await readSuccess<ItemClaimSetResponse>(unclaim)).toMatchObject({
			claimed: false,
		});
		await setOwnClaim(app, host.token, seeded.itemId, false);

		const active = await db
			.select()
			.from(itemClaims)
			.where(eq(itemClaims.itemId, seeded.itemId));
		expect(active.map((row) => row.memberId)).toEqual([
			guestDetail.viewerMemberId,
		]);

		const events = await db
			.select()
			.from(itemClaimEvents)
			.where(eq(itemClaimEvents.itemId, seeded.itemId));
		expect(events).toHaveLength(3);
		expect(
			events.filter(
				(event) =>
					event.memberId === trip.viewerMemberId && event.action === "claimed",
			),
		).toHaveLength(1);
		expect(
			events.filter(
				(event) =>
					event.memberId === trip.viewerMemberId &&
					event.action === "unclaimed",
			),
		).toHaveLength(1);
		expect(
			events.some(
				(event) =>
					event.memberId === guestDetail.viewerMemberId &&
					event.action === "claimed" &&
					event.actorMemberId === guestDetail.viewerMemberId,
			),
		).toBe(true);
	});

	test("requires a confirmed receipt and rejects removed and cross-trip members", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);

		const unconfirmed = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 1000,
			confirmed: false,
		});
		const unconfirmedResponse = await setOwnClaim(
			app,
			host.token,
			unconfirmed.itemId,
			true,
		);
		expect(unconfirmedResponse.status).toBe(409);
		expect(
			(await readTrpcError(unconfirmedResponse)).error.data.apiError?.message,
		).toContain("confirmed");

		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 1000,
			confirmed: true,
		});

		const outsiderResponse = await setOwnClaim(
			app,
			outsider.token,
			seeded.itemId,
			true,
		);
		expect(outsiderResponse.status).toBe(404);

		await db
			.update(tripMembers)
			.set({ removedAt: fixedNow })
			.where(eq(tripMembers.id, guestDetail.viewerMemberId));
		const removedResponse = await setOwnClaim(
			app,
			guest.token,
			seeded.itemId,
			true,
		);
		expect(removedResponse.status).toBe(404);

		expect(
			await db
				.select()
				.from(itemClaims)
				.where(eq(itemClaims.itemId, seeded.itemId)),
		).toEqual([]);
		expect(
			await db
				.select()
				.from(itemClaimEvents)
				.where(eq(itemClaimEvents.itemId, seeded.itemId)),
		).toEqual([]);
	});

	test("allows multiple claimants and further claim changes after a settlement", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});

		expect(
			(await setOwnClaim(app, host.token, seeded.itemId, true)).status,
		).toBe(200);
		expect(
			(await setOwnClaim(app, guest.token, seeded.itemId, true)).status,
		).toBe(200);
		const active = await db
			.select()
			.from(itemClaims)
			.where(eq(itemClaims.itemId, seeded.itemId));
		expect(active).toHaveLength(2);

		await recordSettlement(db, {
			tripId: trip.id,
			fromMemberId: trip.viewerMemberId,
			toMemberId: guestDetail.viewerMemberId,
		});

		// ADR-0016: claims are not frozen by an applied settlement row.
		const unclaimed = await setOwnClaim(app, host.token, seeded.itemId, false);
		expect(unclaimed.status).toBe(200);
		const moderated = await moderateClaim(
			app,
			host.token,
			seeded.itemId,
			guestDetail.viewerMemberId,
		);
		expect(moderated.status).toBe(200);
		expect(
			await db
				.select()
				.from(itemClaims)
				.where(eq(itemClaims.itemId, seeded.itemId)),
		).toEqual([]);
	});

	test("rejects a client-supplied member id", async () => {
		const app = createTestApp();
		const host = await createSession(app);

		const response = await trpcPost(app, host.token, "claim.setOwn", {
			itemId: "item_1",
			claimed: true,
			memberId: "member_other",
		});
		expect(response.status).toBe(400);
	});
});

describe("claim moderation", () => {
	test("lets the host remove another member's claim and records the host as actor", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});

		await setOwnClaim(app, host.token, seeded.itemId, true);
		await setOwnClaim(app, guest.token, seeded.itemId, true);

		const response = await moderateClaim(
			app,
			host.token,
			seeded.itemId,
			guestDetail.viewerMemberId,
		);
		expect(response.status).toBe(200);
		expect(await readSuccess<ItemClaimModerateResponse>(response)).toEqual({
			itemId: seeded.itemId,
			memberId: guestDetail.viewerMemberId,
			removed: true,
		});

		const active = await db
			.select()
			.from(itemClaims)
			.where(eq(itemClaims.itemId, seeded.itemId));
		expect(active.map((row) => row.memberId)).toEqual([trip.viewerMemberId]);

		const removal = await db
			.select()
			.from(itemClaimEvents)
			.where(
				and(
					eq(itemClaimEvents.itemId, seeded.itemId),
					eq(itemClaimEvents.memberId, guestDetail.viewerMemberId),
					eq(itemClaimEvents.action, "moderated_removed"),
				),
			);
		expect(removal).toHaveLength(1);
		expect(removal[0]?.actorMemberId).toBe(trip.viewerMemberId);

		const absent = await moderateClaim(
			app,
			host.token,
			seeded.itemId,
			guestDetail.viewerMemberId,
		);
		expect(await readSuccess<ItemClaimModerateResponse>(absent)).toEqual({
			itemId: seeded.itemId,
			memberId: guestDetail.viewerMemberId,
			removed: false,
		});
	});

	test("denies a receipt creator while the setting is host_only", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const creator = await createSession(app);
		const trip = await createTrip(app, host.token);
		const creatorDetail = await joinTrip(
			app,
			creator.token,
			host.token,
			trip.id,
		);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: creatorDetail.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});
		await setOwnClaim(app, host.token, seeded.itemId, true);

		const response = await moderateClaim(
			app,
			creator.token,
			seeded.itemId,
			trip.viewerMemberId,
		);
		expect(response.status).toBe(403);
		expect(
			await db
				.select()
				.from(itemClaims)
				.where(eq(itemClaims.itemId, seeded.itemId)),
		).toHaveLength(1);
	});

	test("allows creator moderation after the host enables it", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const creator = await createSession(app);
		const trip = await createTrip(app, host.token);
		const creatorDetail = await joinTrip(
			app,
			creator.token,
			host.token,
			trip.id,
		);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: creatorDetail.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});
		await setOwnClaim(app, host.token, seeded.itemId, true);
		await trpcPost(app, host.token, "trip.updateClaimModeration", {
			tripId: trip.id,
			mode: "host_and_receipt_creator",
		});

		const response = await moderateClaim(
			app,
			creator.token,
			seeded.itemId,
			trip.viewerMemberId,
		);
		expect(response.status).toBe(200);
		expect(
			await readSuccess<ItemClaimModerateResponse>(response),
		).toMatchObject({ removed: true });
	});

	test("resolves creator authority through a principal merge", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const account = await createSession(app, {
			isAnonymous: false,
			email: "merged-creator@example.com",
		});
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(app, guest.token, host.token, trip.id);
		const accountMemberId = nextId("member");

		await db.insert(tripMembers).values({
			id: accountMemberId,
			tripId: trip.id,
			principalId: account.principalId,
			displayName: "Account",
			isHost: false,
			joinedAt: fixedNow,
		});
		await db.insert(principalMerges).values({
			guestPrincipalId: guest.principalId,
			accountPrincipalId: account.principalId,
			createdAt: fixedNow,
		});
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: guestDetail.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});
		await setOwnClaim(app, host.token, seeded.itemId, true);
		await trpcPost(app, host.token, "trip.updateClaimModeration", {
			tripId: trip.id,
			mode: "host_and_receipt_creator",
		});

		const response = await moderateClaim(
			app,
			account.token,
			seeded.itemId,
			trip.viewerMemberId,
		);
		expect(response.status).toBe(200);
		expect(
			await readSuccess<ItemClaimModerateResponse>(response),
		).toMatchObject({ removed: true });
	});

	test("falls back to host-only for a legacy receipt with no creator", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const member = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinTrip(app, member.token, host.token, trip.id);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: null,
			totalCents: 2000,
			confirmed: true,
		});
		await setOwnClaim(app, host.token, seeded.itemId, true);
		await trpcPost(app, host.token, "trip.updateClaimModeration", {
			tripId: trip.id,
			mode: "host_and_receipt_creator",
		});

		const response = await moderateClaim(
			app,
			member.token,
			seeded.itemId,
			trip.viewerMemberId,
		);
		expect(response.status).toBe(403);
	});

	test("rejects a target member from another trip", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const otherHost = await createSession(app);
		const otherGuest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const otherTrip = await createTrip(app, otherHost.token);
		const otherGuestDetail = await joinTrip(
			app,
			otherGuest.token,
			otherHost.token,
			otherTrip.id,
		);
		const seeded = await seedReceipt(db, {
			tripId: trip.id,
			createdByMemberId: trip.viewerMemberId,
			totalCents: 2000,
			confirmed: true,
		});

		const response = await moderateClaim(
			app,
			host.token,
			seeded.itemId,
			otherGuestDetail.viewerMemberId,
		);
		expect(response.status).toBe(400);
	});
});
