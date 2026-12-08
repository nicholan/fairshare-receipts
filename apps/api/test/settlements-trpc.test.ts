import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import { type Database, settlements } from "@fairshare/db";
import type {
	ReceiptDetail,
	SettlementSummary,
	TripBalance,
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

let ipCounter = 240;

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

function nextIp(): string {
	ipCounter += 1;
	return `192.0.2.${ipCounter % 200}`;
}

async function createTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	name = "Settlement trip",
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

function firstItemId(receipt: ReceiptDetail): string {
	const itemId = receipt.items[0]?.id;
	if (itemId === undefined) {
		throw new Error("Expected a receipt item");
	}
	return itemId;
}

function recordSettlement(
	app: ReturnType<typeof createTestApp>,
	token: string,
	input: {
		readonly tripId: string;
		readonly fromMemberId: string;
		readonly toMemberId: string;
		readonly amountCents: number;
	},
): Promise<Response> {
	return trpcPost(app, token, "settlement.record", input);
}

function voidSettlement(
	app: ReturnType<typeof createTestApp>,
	token: string,
	settlementId: string,
): Promise<Response> {
	return trpcPost(app, token, "settlement.void", { settlementId });
}

async function getBalance(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<TripBalance> {
	return readSuccess<TripBalance>(
		await trpcGet(app, token, "balance.getTrip", { tripId }),
	);
}

/**
 * Host-paid receipt whose single item is claimed by the guest: the guest owes
 * the host 2000 and the host is a 2000 creditor, so either side is a valid
 * settlement endpoint.
 */
async function setupDebt(app: ReturnType<typeof createTestApp>) {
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
	const receipt = await readSuccess<ReceiptDetail>(
		await trpcPost(app, host.token, "receipt.create", {
			tripId: trip.id,
			items: [
				{
					description: "Dinner",
					quantity: 1,
					unitPriceCents: 2000,
					totalCents: 2000,
				},
			],
			totalCents: 2000,
		}),
	);
	expect(
		(
			await trpcPost(app, host.token, "receipt.setPaymentShares", {
				receiptId: receipt.id,
				shares: [{ memberId: trip.viewerMemberId, amountCents: 2000 }],
			})
		).status,
	).toBe(200);
	expect(
		(
			await trpcPost(app, host.token, "receipt.confirm", {
				receiptId: receipt.id,
			})
		).status,
	).toBe(200);
	const itemId = firstItemId(receipt);
	expect(
		(
			await trpcPost(app, guest.token, "claim.setOwn", {
				itemId,
				claimed: true,
			})
		).status,
	).toBe(200);

	return { host, guest, trip, guestDetail, receipt, itemId };
}

describe("settlement.record", () => {
	test("records a full payment by the payer and nets the balance", async () => {
		const app = createTestApp();
		const db = makeDb();
		const { host, guest, trip, guestDetail } = await setupDebt(app);

		const response = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 2000,
		});
		expect(response.status).toBe(200);
		const recorded = await readSuccess<SettlementSummary>(response);
		expect(recorded).toMatchObject({
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			fromDisplayName: "Guest",
			toDisplayName: "Host",
			amountCents: 2000,
			voidedAt: null,
		});

		const rows = await db
			.select()
			.from(settlements)
			.where(eq(settlements.id, recorded.id));
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 2000,
			createdByMemberId: guestDetail.viewerMemberId,
			voidedAt: null,
			voidedByMemberId: null,
		});

		const balance = await getBalance(app, host.token, trip.id);
		expect(balance.transfers).toEqual([]);
		expect(
			balance.members.find(
				(member) => member.memberId === guestDetail.viewerMemberId,
			)?.netCents,
		).toBe(0);
		expect(
			balance.members.find((member) => member.memberId === trip.viewerMemberId)
				?.netCents,
		).toBe(0);
		expect(balance.settlements).toHaveLength(1);
		expect(balance.settlements[0]).toMatchObject({
			id: recorded.id,
			amountCents: 2000,
			voidedAt: null,
		});
	});

	test("accepts partial payments and rejects an overpayment", async () => {
		const app = createTestApp();
		const { host, guest, trip, guestDetail } = await setupDebt(app);

		const first = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 1200,
		});
		expect(first.status).toBe(200);

		const overpay = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 900,
		});
		expect(overpay.status).toBe(400);
		// BAD_REQUEST messages are deliberately sanitized by the error formatter;
		// the stable code is the contract, and the mobile form also caps locally.
		expect((await readTrpcError(overpay)).error.data.apiError?.code).toBe(
			"bad_request",
		);

		const balanceAfterPartial = await getBalance(app, host.token, trip.id);
		expect(balanceAfterPartial.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 800,
			},
		]);

		const remainder = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 800,
		});
		expect(remainder.status).toBe(200);
		expect((await getBalance(app, host.token, trip.id)).transfers).toEqual([]);
	});

	test("lets the host record on behalf and rejects another member", async () => {
		const app = createTestApp();
		const { host, guest, trip, guestDetail } = await setupDebt(app);
		const other = await createSession(app);
		const otherDetail = await joinTrip(
			app,
			other.token,
			host.token,
			trip.id,
			"Other",
		);

		const denied = await recordSettlement(app, other.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 100,
		});
		expect(denied.status).toBe(403);

		const byHost = await recordSettlement(app, host.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 100,
		});
		expect(byHost.status).toBe(200);
		const recorded = await readSuccess<SettlementSummary>(byHost);
		const db = makeDb();
		const [row] = await db
			.select()
			.from(settlements)
			.where(eq(settlements.id, recorded.id));
		expect(row?.createdByMemberId).toBe(trip.viewerMemberId);

		// The guest remains the only debtor and still controls their payment.
		expect(
			(
				await recordSettlement(app, guest.token, {
					tripId: trip.id,
					fromMemberId: guestDetail.viewerMemberId,
					toMemberId: otherDetail.viewerMemberId,
					amountCents: 100,
				})
			).status,
		).toBe(400);
	});

	test("rejects outsiders, cross-trip members, self-settlements, and bad amounts", async () => {
		const app = createTestApp();
		const { host, guest, trip, guestDetail } = await setupDebt(app);
		const outsider = await createSession(app);

		const outsiderAttempt = await recordSettlement(app, outsider.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 100,
		});
		expect(outsiderAttempt.status).toBe(404);

		const otherHost = await createSession(app);
		const otherTrip = await createTrip(app, otherHost.token, "Other trip");
		const otherMembership = await joinTrip(
			app,
			guest.token,
			otherHost.token,
			otherTrip.id,
			"Guest elsewhere",
		);
		const crossTrip = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: otherMembership.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 100,
		});
		expect(crossTrip.status).toBe(400);

		const selfSettlement = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: guestDetail.viewerMemberId,
			amountCents: 100,
		});
		expect(selfSettlement.status).toBe(400);

		const zero = await recordSettlement(app, guest.token, {
			tripId: trip.id,
			fromMemberId: guestDetail.viewerMemberId,
			toMemberId: trip.viewerMemberId,
			amountCents: 0,
		});
		expect(zero.status).toBe(400);

		// The host is a net creditor, so they cannot record a payment outward.
		const notADebtor = await recordSettlement(app, host.token, {
			tripId: trip.id,
			fromMemberId: trip.viewerMemberId,
			toMemberId: guestDetail.viewerMemberId,
			amountCents: 100,
		});
		expect(notADebtor.status).toBe(400);
	});

	test("does not freeze later receipt confirmation or claim changes", async () => {
		const app = createTestApp();
		const { host, guest, trip, guestDetail } = await setupDebt(app);

		expect(
			(
				await recordSettlement(app, guest.token, {
					tripId: trip.id,
					fromMemberId: guestDetail.viewerMemberId,
					toMemberId: trip.viewerMemberId,
					amountCents: 2000,
				})
			).status,
		).toBe(200);

		const laterReceipt = await readSuccess<ReceiptDetail>(
			await trpcPost(app, host.token, "receipt.create", {
				tripId: trip.id,
				items: [
					{
						description: "Taxi",
						quantity: 1,
						unitPriceCents: 500,
						totalCents: 500,
					},
				],
				totalCents: 500,
			}),
		);
		expect(
			(
				await trpcPost(app, host.token, "receipt.setPaymentShares", {
					receiptId: laterReceipt.id,
					shares: [{ memberId: trip.viewerMemberId, amountCents: 500 }],
				})
			).status,
		).toBe(200);
		expect(
			(
				await trpcPost(app, host.token, "receipt.confirm", {
					receiptId: laterReceipt.id,
				})
			).status,
		).toBe(200);

		expect(
			(
				await trpcPost(app, guest.token, "claim.setOwn", {
					itemId: firstItemId(laterReceipt),
					claimed: true,
				})
			).status,
		).toBe(200);
	});
});

describe("settlement.void", () => {
	test("is host-only, idempotent, and restores the outstanding balance", async () => {
		const app = createTestApp();
		const db = makeDb();
		const { host, guest, trip, guestDetail } = await setupDebt(app);

		const recorded = await readSuccess<SettlementSummary>(
			await recordSettlement(app, guest.token, {
				tripId: trip.id,
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 2000,
			}),
		);

		const selfVoid = await voidSettlement(app, guest.token, recorded.id);
		expect(selfVoid.status).toBe(403);

		const voidedResponse = await voidSettlement(app, host.token, recorded.id);
		expect(voidedResponse.status).toBe(200);
		const voided = await readSuccess<SettlementSummary>(voidedResponse);
		expect(voided.voidedAt).not.toBeNull();

		const [row] = await db
			.select()
			.from(settlements)
			.where(eq(settlements.id, recorded.id));
		expect(row?.voidedByMemberId).toBe(trip.viewerMemberId);

		const balance = await getBalance(app, host.token, trip.id);
		expect(balance.transfers).toEqual([
			{
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 2000,
			},
		]);
		expect(balance.settlements).toHaveLength(1);
		expect(balance.settlements[0]).toMatchObject({
			id: recorded.id,
			voidedAt: voided.voidedAt,
		});

		// A repeated void is an idempotent success and preserves the original
		// void metadata.
		const repeated = await voidSettlement(app, host.token, recorded.id);
		expect(repeated.status).toBe(200);
		expect((await readSuccess<SettlementSummary>(repeated)).voidedAt).toBe(
			voided.voidedAt,
		);
	});

	test("rejects an unknown settlement and a non-member", async () => {
		const app = createTestApp();
		const { host, guest, trip, guestDetail } = await setupDebt(app);
		const recorded = await readSuccess<SettlementSummary>(
			await recordSettlement(app, guest.token, {
				tripId: trip.id,
				fromMemberId: guestDetail.viewerMemberId,
				toMemberId: trip.viewerMemberId,
				amountCents: 100,
			}),
		);

		expect(
			(await voidSettlement(app, host.token, "missing_settlement")).status,
		).toBe(404);

		const outsider = await createSession(app);
		expect(
			(await voidSettlement(app, outsider.token, recorded.id)).status,
		).toBe(404);
	});
});
