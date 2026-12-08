import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import { type Database, settlements } from "@fairshare/db";
import type {
	ReceiptDetail,
	TripBalance,
	TripDetail,
	TripJoinCodeResponse,
} from "@fairshare/shared";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, test } from "vitest";

import { createTestApp } from "./auth-helpers";
import { createSession, readSuccess, trpcGet, trpcPost } from "./trpc-helpers";

let ipCounter = 40;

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
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcPost(app, token, "trip.create", {
			name: "Balance trip",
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
	displayName: string,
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

function confirmReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	receiptId: string,
): Promise<Response> {
	return trpcPost(app, token, "receipt.confirm", { receiptId });
}

function claimItem(
	app: ReturnType<typeof createTestApp>,
	token: string,
	itemId: string,
): Promise<Response> {
	return trpcPost(app, token, "claim.setOwn", { itemId, claimed: true });
}

function getBalance(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<Response> {
	return trpcGet(app, token, "balance.getTrip", { tripId });
}

async function createConfirmedReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	overrides: Record<string, unknown> = {},
): Promise<ReceiptDetail> {
	const receipt = await readSuccess<ReceiptDetail>(
		await createReceipt(app, token, tripId, overrides),
	);
	const total = receipt.totalCents;
	const payer = receipt.viewerMemberId;
	expect(
		(
			await setShares(app, token, receipt.id, [
				{ memberId: payer, amountCents: total },
			])
		).status,
	).toBe(200);
	expect((await confirmReceipt(app, token, receipt.id)).status).toBe(200);
	return receipt;
}

function firstItemId(receipt: ReceiptDetail): string {
	const itemId = receipt.items[0]?.id;
	if (itemId === undefined) {
		throw new Error("Expected a receipt item");
	}
	return itemId;
}

describe("balance.getTrip", () => {
	test("returns zeroed active members and hides the trip from outsiders", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);

		const response = await getBalance(app, host.token, trip.id);
		expect(response.status).toBe(200);
		const balance = await readSuccess<TripBalance>(response);
		expect(balance).toMatchObject({
			tripId: trip.id,
			currency: "EUR",
			transfers: [],
			unclaimedCents: 0,
			totalPaidCents: 0,
			totalOwedCents: 0,
			confirmedReceiptCount: 0,
			settlements: [],
			settlementsTruncated: false,
		});
		expect(balance.members).toEqual([
			{
				memberId: trip.viewerMemberId,
				displayName: "Host",
				paidCents: 0,
				owedCents: 0,
				netCents: 0,
			},
		]);

		expect((await getBalance(app, outsider.token, trip.id)).status).toBe(404);
		expect((await getBalance(app, host.token, "missing_trip")).status).toBe(
			404,
		);
	});

	test("splits an item between claimants and allocates extras proportionally", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);

		const receipt = await createConfirmedReceipt(app, host.token, trip.id, {
			taxCents: 200,
			totalCents: 2200,
		});
		const itemId = firstItemId(receipt);
		expect((await claimItem(app, host.token, itemId)).status).toBe(200);
		expect((await claimItem(app, guest.token, itemId)).status).toBe(200);

		const balance = await readSuccess<TripBalance>(
			await getBalance(app, guest.token, trip.id),
		);
		expect(balance.confirmedReceiptCount).toBe(1);
		expect(balance.totalPaidCents).toBe(2200);
		expect(balance.totalOwedCents).toBe(2200);
		expect(balance.unclaimedCents).toBe(0);

		const hostRow = balance.members.find(
			(member) => member.memberId === trip.viewerMemberId,
		);
		expect(hostRow).toMatchObject({
			displayName: "Host",
			paidCents: 2200,
			owedCents: 1100,
			netCents: 1100,
		});
		const guestRow = balance.members.find(
			(member) => member.memberId === guestDetail.viewerMemberId,
		);
		expect(guestRow).toMatchObject({
			displayName: "Guest",
			paidCents: 0,
			owedCents: 1100,
			netCents: -1100,
		});
		expect(balance.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 1100,
			},
		]);
	});

	test("keeps unclaimed items explicit and ignores drafts", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);

		const receipt = await createConfirmedReceipt(app, host.token, trip.id, {
			items: [
				{
					description: "Starter",
					quantity: 1,
					unitPriceCents: 1000,
					totalCents: 1000,
				},
				{
					description: "Dessert",
					quantity: 1,
					unitPriceCents: 1000,
					totalCents: 1000,
				},
			],
			totalCents: 2000,
		});
		expect(
			(await claimItem(app, guest.token, firstItemId(receipt))).status,
		).toBe(200);

		// A draft never contributes, even though it has no shares yet.
		expect((await createReceipt(app, host.token, trip.id)).status).toBe(200);

		const balance = await readSuccess<TripBalance>(
			await getBalance(app, host.token, trip.id),
		);
		expect(balance.confirmedReceiptCount).toBe(1);
		expect(balance.totalPaidCents).toBe(2000);
		expect(balance.totalOwedCents).toBe(1000);
		expect(balance.unclaimedCents).toBe(1000);
		const guestRow = balance.members.find(
			(member) => member.memberId === guestDetail.viewerMemberId,
		);
		expect(guestRow).toMatchObject({ paidCents: 0, owedCents: 1000 });
		expect(balance.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 1000,
			},
		]);
	});

	test("aggregates multiple receipts and multiple payers", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);

		const first = await createConfirmedReceipt(app, host.token, trip.id, {
			totalCents: 2000,
		});
		expect((await claimItem(app, guest.token, firstItemId(first))).status).toBe(
			200,
		);

		const second = await readSuccess<ReceiptDetail>(
			await createReceipt(app, host.token, trip.id, {
				items: [
					{
						description: "Coffee",
						quantity: 1,
						unitPriceCents: 1000,
						totalCents: 1000,
					},
				],
				totalCents: 1000,
			}),
		);
		expect(
			(
				await setShares(app, host.token, second.id, [
					{ memberId: trip.viewerMemberId, amountCents: 500 },
					{ memberId: guestDetail.viewerMemberId, amountCents: 500 },
				])
			).status,
		).toBe(200);
		expect((await confirmReceipt(app, host.token, second.id)).status).toBe(200);
		expect((await claimItem(app, host.token, firstItemId(second))).status).toBe(
			200,
		);

		const balance = await readSuccess<TripBalance>(
			await getBalance(app, host.token, trip.id),
		);
		expect(balance.confirmedReceiptCount).toBe(2);
		expect(balance.totalPaidCents).toBe(3000);
		expect(balance.totalOwedCents).toBe(3000);
		expect(balance.unclaimedCents).toBe(0);
		const hostRow = balance.members.find(
			(member) => member.memberId === trip.viewerMemberId,
		);
		expect(hostRow).toMatchObject({
			paidCents: 2500,
			owedCents: 1000,
			netCents: 1500,
		});
		const guestRow = balance.members.find(
			(member) => member.memberId === guestDetail.viewerMemberId,
		);
		expect(guestRow).toMatchObject({
			paidCents: 500,
			owedCents: 2000,
			netCents: -1500,
		});
		expect(balance.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 1500,
			},
		]);
	});

	test("nets recorded settlements into the outstanding balance", async () => {
		const app = createTestApp();
		const db = makeDb();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);

		const receipt = await createConfirmedReceipt(app, host.token, trip.id);
		const itemId = firstItemId(receipt);
		expect((await claimItem(app, guest.token, itemId)).status).toBe(200);

		await db.insert(settlements).values([
			{
				id: nextId("settlement"),
				tripId: trip.id,
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 500,
				recordedAt: new Date("2026-12-08T10:00:00.000Z"),
				createdByMemberId: guestDetail.viewerMemberId,
			},
			{
				// A voided row stays visible but must not affect the netting.
				id: nextId("settlement"),
				tripId: trip.id,
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 100,
				recordedAt: new Date("2026-12-08T11:00:00.000Z"),
				createdByMemberId: guestDetail.viewerMemberId,
				voidedAt: new Date("2026-12-08T12:00:00.000Z"),
				voidedByMemberId: trip.viewerMemberId,
			},
		]);

		const balance = await readSuccess<TripBalance>(
			await getBalance(app, host.token, trip.id),
		);

		const hostRow = balance.members.find(
			(member) => member.memberId === trip.viewerMemberId,
		);
		expect(hostRow).toMatchObject({
			paidCents: 2000,
			owedCents: 0,
			netCents: 1500,
		});
		const guestRow = balance.members.find(
			(member) => member.memberId === guestDetail.viewerMemberId,
		);
		expect(guestRow).toMatchObject({
			paidCents: 0,
			owedCents: 2000,
			netCents: -1500,
		});
		expect(balance.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 1500,
			},
		]);
		expect(balance.totalPaidCents).toBe(2000);
		expect(balance.totalOwedCents).toBe(2000);
		expect(balance.unclaimedCents).toBe(0);
		expect(balance.settlements).toHaveLength(2);
		expect(balance.settlements[0]).toMatchObject({
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			fromDisplayName: "Guest",
			toDisplayName: "Host",
			amountCents: 100,
			voidedAt: "2026-12-08T12:00:00.000Z",
		});
		expect(balance.settlements[1]).toMatchObject({ amountCents: 500 });
		expect(balance.settlementsTruncated).toBe(false);
	});
});
