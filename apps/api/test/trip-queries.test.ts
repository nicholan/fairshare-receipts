import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	checkItemClaimIntegrity,
	checkSettlementIntegrity,
	createAccountPrincipal,
	createGuestPrincipal,
	type Database,
	getReceipt,
	getReceiptItem,
	getTrip,
	listReceiptsForTrip,
	listTripMemberPrincipals,
	listTripMembers,
	listTripsForPrincipal,
	mergeGuestIntoAccount,
	principalMerges,
	receiptItems,
	receipts,
	tripMembers,
	trips,
} from "@fairshare/db";
import {
	simplifyAcrossTrips,
	toCents,
	toPrincipalContributions,
} from "@fairshare/shared";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

const now = new Date("2026-12-04T10:00:00Z");

let nextId = 0;
function testId(prefix: string): string {
	nextId += 1;
	return `${prefix}_${nextId}`;
}

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

async function createTrip(db: Database, name: string): Promise<string> {
	const id = testId("trip");
	await db.insert(trips).values({
		id,
		name,
		currency: "EUR",
		joinCode: testId("join"),
		createdAt: now,
	});
	return id;
}

async function addMember(
	db: Database,
	input: {
		readonly tripId: string;
		readonly principalId: string | null;
		readonly displayName: string;
		readonly removed?: boolean;
	},
): Promise<string> {
	const id = testId("member");
	await db.insert(tripMembers).values({
		id,
		tripId: input.tripId,
		principalId: input.principalId,
		displayName: input.displayName,
		isHost: false,
		joinedAt: now,
		removedAt: input.removed === true ? now : null,
	});
	return id;
}

async function createReceipt(
	db: Database,
	tripId: string,
	confirmed = true,
): Promise<string> {
	const id = testId("receipt");
	await db.insert(receipts).values({
		id,
		tripId,
		merchant: "Test merchant",
		totalCents: 2500,
		confirmedAt: confirmed ? now : null,
		createdAt: now,
		updatedAt: now,
	});
	return id;
}

async function createReceiptItem(
	db: Database,
	receiptId: string,
	description: string,
): Promise<string> {
	const id = testId("item");
	await db.insert(receiptItems).values({
		id,
		receiptId,
		description,
		unitPriceCents: 1000,
		totalCents: 1000,
	});
	return id;
}

describe("trip and member reads", () => {
	it("reads a trip and includes removed members in its member list", async () => {
		const db = makeDb();
		const activePrincipal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const removedPrincipal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Read trip");
		const activeMemberId = await addMember(db, {
			tripId,
			principalId: activePrincipal.id,
			displayName: "Active",
		});
		const removedMemberId = await addMember(db, {
			tripId,
			principalId: removedPrincipal.id,
			displayName: "Removed",
			removed: true,
		});

		expect(await getTrip(db, tripId)).toMatchObject({
			id: tripId,
			name: "Read trip",
			currency: "EUR",
		});
		expect(await getTrip(db, testId("missing"))).toBeNull();

		const members = await listTripMembers(db, tripId);
		expect(members).toHaveLength(2);
		const byId = new Map(members.map((member) => [member.id, member]));
		expect(byId.get(activeMemberId)).toMatchObject({
			principalId: activePrincipal.id,
			removedAt: null,
		});
		expect(byId.get(removedMemberId)).toMatchObject({
			principalId: removedPrincipal.id,
			removedAt: now,
		});
	});
});

describe("principal mapping reads", () => {
	it("lists a principal's trips and resolves member ids to principals", async () => {
		const db = makeDb();
		const ana = await createGuestPrincipal(db, { id: testId("prn"), now });
		const bo = await createGuestPrincipal(db, { id: testId("prn"), now });
		const tripA = await createTrip(db, "Trip A");
		const tripB = await createTrip(db, "Trip B");
		const anaA = await addMember(db, {
			tripId: tripA,
			principalId: ana.id,
			displayName: "Ana",
		});
		const boA = await addMember(db, {
			tripId: tripA,
			principalId: bo.id,
			displayName: "Bo",
		});
		const anaB = await addMember(db, {
			tripId: tripB,
			principalId: ana.id,
			displayName: "Ana",
		});
		const boB = await addMember(db, {
			tripId: tripB,
			principalId: bo.id,
			displayName: "Bo",
		});

		const memberships = await listTripsForPrincipal(db, ana.id);
		expect(memberships).toHaveLength(2);
		expect(memberships.map((row) => row.trip.id).sort()).toEqual(
			[tripA, tripB].sort(),
		);
		expect(memberships.every((row) => row.member.id !== boA)).toBe(true);
		expect(memberships.every((row) => row.member.principalId === ana.id)).toBe(
			true,
		);

		const links = await listTripMemberPrincipals(db, [tripA, tripB]);
		expect(links).toHaveLength(4);
		const byMember = new Map(links.map((link) => [link.memberId, link]));
		expect(byMember.get(anaA)).toEqual({
			tripId: tripA,
			memberId: anaA,
			principalId: ana.id,
		});
		expect(byMember.get(boA)).toEqual({
			tripId: tripA,
			memberId: boA,
			principalId: bo.id,
		});
		expect(byMember.get(anaB)).toEqual({
			tripId: tripB,
			memberId: anaB,
			principalId: ana.id,
		});
		expect(byMember.get(boB)).toEqual({
			tripId: tripB,
			memberId: boB,
			principalId: bo.id,
		});

		expect(await listTripMemberPrincipals(db, [])).toEqual([]);
	});

	it("retains removed memberships in a principal's trip history", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Former trip");
		await addMember(db, {
			tripId,
			principalId: principal.id,
			displayName: "Former member",
			removed: true,
		});

		const memberships = await listTripsForPrincipal(db, principal.id);
		expect(memberships).toHaveLength(1);
		expect(memberships[0]?.member.removedAt).toEqual(now);
	});

	it("resolves a merged guest's removed and conflicting memberships to the account", async () => {
		const db = makeDb();
		const guest = await createGuestPrincipal(db, { id: testId("prn"), now });
		const account = await createAccountPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const activeTripId = await createTrip(db, "Active trip");
		const removedTripId = await createTrip(db, "Removed trip");
		const conflictTripId = await createTrip(db, "Conflict trip");
		const guestActiveMemberId = await addMember(db, {
			tripId: activeTripId,
			principalId: guest.id,
			displayName: "Guest",
		});
		const guestRemovedMemberId = await addMember(db, {
			tripId: removedTripId,
			principalId: guest.id,
			displayName: "Guest",
			removed: true,
		});
		const guestConflictMemberId = await addMember(db, {
			tripId: conflictTripId,
			principalId: guest.id,
			displayName: "Guest",
		});
		const accountConflictMemberId = await addMember(db, {
			tripId: conflictTripId,
			principalId: account.id,
			displayName: "Account",
		});

		const merge = await mergeGuestIntoAccount(db, {
			guestPrincipalId: guest.id,
			accountPrincipalId: account.id,
			now,
		});
		expect(merge.movedMemberIds).toEqual([guestActiveMemberId]);
		expect(merge.conflictMemberIds).toEqual([guestConflictMemberId]);

		// The merge intentionally leaves removed and conflicting rows on the
		// guest principal; the query layer must resolve them for balances.
		const removedRows = await listTripMembers(db, removedTripId);
		expect(
			removedRows.find((row) => row.id === guestRemovedMemberId)?.principalId,
		).toBe(guest.id);
		const conflictRows = await listTripMembers(db, conflictTripId);
		expect(
			conflictRows.find((row) => row.id === guestConflictMemberId)?.principalId,
		).toBe(guest.id);

		const links = await listTripMemberPrincipals(db, [
			activeTripId,
			removedTripId,
			conflictTripId,
		]);
		const byMember = new Map(links.map((link) => [link.memberId, link]));
		expect(byMember.get(guestActiveMemberId)?.principalId).toBe(account.id);
		expect(byMember.get(guestRemovedMemberId)?.principalId).toBe(account.id);
		expect(byMember.get(guestConflictMemberId)?.principalId).toBe(account.id);
		expect(byMember.get(accountConflictMemberId)?.principalId).toBe(account.id);

		const contributions = toPrincipalContributions(links, [
			{
				memberId: guestActiveMemberId,
				paidCents: toCents(300),
				owedCents: toCents(100),
			},
			{
				memberId: guestRemovedMemberId,
				paidCents: toCents(500),
				owedCents: toCents(200),
			},
			{
				memberId: guestConflictMemberId,
				paidCents: toCents(200),
				owedCents: toCents(400),
			},
		]);
		expect(contributions).toEqual([
			{ participantId: account.id, paidCents: 1000, owedCents: 700 },
		]);

		const memberships = await listTripsForPrincipal(db, account.id);
		expect(memberships.map((row) => row.trip.id).sort()).toEqual(
			[activeTripId, removedTripId, conflictTripId].sort(),
		);
		expect(
			memberships.find((row) => row.trip.id === conflictTripId)?.member.id,
		).toBe(accountConflictMemberId);
	});

	it("fails closed when a guest has multiple merge targets", async () => {
		const db = makeDb();
		const guest = await createGuestPrincipal(db, { id: testId("prn"), now });
		const accountA = await createAccountPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const accountB = await createAccountPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Ambiguous merge trip");
		await addMember(db, {
			tripId,
			principalId: guest.id,
			displayName: "Guest",
		});

		await db.insert(principalMerges).values([
			{
				guestPrincipalId: guest.id,
				accountPrincipalId: accountA.id,
				createdAt: now,
			},
			{
				guestPrincipalId: guest.id,
				accountPrincipalId: accountB.id,
				createdAt: now,
			},
		]);

		await expect(listTripMemberPrincipals(db, [tripId])).rejects.toThrow(
			"multiple merge targets",
		);
	});

	it("chunks more trip ids than D1 can bind in one query", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripA = await createTrip(db, "Chunk trip A");
		const tripB = await createTrip(db, "Chunk trip B");
		await addMember(db, {
			tripId: tripA,
			principalId: principal.id,
			displayName: "A",
		});
		await addMember(db, {
			tripId: tripB,
			principalId: principal.id,
			displayName: "B",
		});

		const tripIds = [
			tripA,
			tripB,
			...Array.from({ length: 118 }, () => testId("missing_trip")),
		];
		const links = await listTripMemberPrincipals(db, tripIds);
		expect(links).toHaveLength(2);
		expect(new Set(links.map((link) => link.tripId))).toEqual(
			new Set([tripA, tripB]),
		);
	});

	it("fails closed when a membership has no principal id", async () => {
		const db = makeDb();
		const tripId = await createTrip(db, "Legacy trip");
		await addMember(db, {
			tripId,
			principalId: null,
			displayName: "Legacy member",
		});

		await expect(listTripMemberPrincipals(db, [tripId])).rejects.toThrow(
			"has no principal id",
		);
	});
});

describe("principal-keyed balances", () => {
	it("aggregates one principal's different member ids across two trips", async () => {
		const db = makeDb();
		const ana = await createGuestPrincipal(db, { id: testId("prn"), now });
		const bo = await createGuestPrincipal(db, { id: testId("prn"), now });
		const tripA = await createTrip(db, "Trip A");
		const tripB = await createTrip(db, "Trip B");
		const anaA = await addMember(db, {
			tripId: tripA,
			principalId: ana.id,
			displayName: "Ana",
		});
		const boA = await addMember(db, {
			tripId: tripA,
			principalId: bo.id,
			displayName: "Bo",
		});
		const anaB = await addMember(db, {
			tripId: tripB,
			principalId: ana.id,
			displayName: "Ana",
		});
		const boB = await addMember(db, {
			tripId: tripB,
			principalId: bo.id,
			displayName: "Bo",
		});

		const tripALinks = await listTripMemberPrincipals(db, [tripA]);
		const tripAContributions = toPrincipalContributions(tripALinks, [
			{
				memberId: anaA,
				paidCents: toCents(2000),
				owedCents: toCents(1000),
			},
			{
				memberId: boA,
				paidCents: toCents(0),
				owedCents: toCents(1000),
			},
		]);
		const tripBLinks = await listTripMemberPrincipals(db, [tripB]);
		const tripBContributions = toPrincipalContributions(tripBLinks, [
			{
				memberId: anaB,
				paidCents: toCents(0),
				owedCents: toCents(700),
			},
			{
				memberId: boB,
				paidCents: toCents(700),
				owedCents: toCents(0),
			},
		]);

		// The balance input is keyed by principal, never by per-trip member id.
		expect(
			tripAContributions.find(
				(contribution) => contribution.participantId === ana.id,
			),
		).toEqual({
			participantId: ana.id,
			paidCents: 2000,
			owedCents: 1000,
		});
		expect(
			tripAContributions.some(
				(contribution) => contribution.participantId === anaA,
			),
		).toBe(false);

		// Without principal mapping Ana and Bo would appear twice under different
		// member ids and this would not net to a single transfer.
		const summary = simplifyAcrossTrips([
			tripAContributions,
			tripBContributions,
		]);
		expect(summary.transfers).toEqual([
			{
				fromParticipantId: bo.id,
				toParticipantId: ana.id,
				amountCents: 300,
			},
		]);
		expect(summary.unallocatedCents).toBe(0);
	});
});

describe("receipt reads", () => {
	it("reads a receipt and resolves an item's receipt trip", async () => {
		const db = makeDb();
		const tripId = await createTrip(db, "Receipt trip");
		const otherTripId = await createTrip(db, "Other trip");
		const receiptId = await createReceipt(db, tripId);
		const itemId = await createReceiptItem(db, receiptId, "Coffee");

		expect(await getReceipt(db, receiptId)).toMatchObject({
			id: receiptId,
			tripId,
			totalCents: 2500,
		});
		expect(await getReceipt(db, testId("missing"))).toBeNull();

		expect(
			(await listReceiptsForTrip(db, tripId)).map((row) => row.id),
		).toEqual([receiptId]);
		expect(await listReceiptsForTrip(db, otherTripId)).toEqual([]);

		const item = await getReceiptItem(db, itemId);
		expect(item?.item.id).toBe(itemId);
		expect(item?.receipt.id).toBe(receiptId);
		expect(item?.receipt.tripId).toBe(tripId);
		expect(await getReceiptItem(db, testId("missing"))).toBeNull();
	});
});

describe("item claim integrity", () => {
	it("accepts members in the item's trip and deduplicates ids", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Claim trip");
		const memberId = await addMember(db, {
			tripId,
			principalId: principal.id,
			displayName: "Claimant",
		});
		const receiptId = await createReceipt(db, tripId);
		const itemId = await createReceiptItem(db, receiptId, "Coffee");

		expect(
			await checkItemClaimIntegrity(db, {
				itemId,
				memberIds: [memberId, memberId],
			}),
		).toEqual({ ok: true, itemId, tripId, memberIds: [memberId] });

		expect(
			await checkItemClaimIntegrity(db, { itemId, memberIds: [] }),
		).toEqual({ ok: true, itemId, tripId, memberIds: [] });
	});

	it("rejects claims on an unconfirmed receipt", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Claim trip");
		const memberId = await addMember(db, {
			tripId,
			principalId: principal.id,
			displayName: "Claimant",
		});
		const receiptId = await createReceipt(db, tripId, false);
		const itemId = await createReceiptItem(db, receiptId, "Coffee");

		expect(
			await checkItemClaimIntegrity(db, {
				itemId,
				memberIds: [memberId],
			}),
		).toEqual({ ok: false, reason: "receipt_not_confirmed" });
	});

	it("checks a claim set larger than D1's bound-parameter limit", async () => {
		const db = makeDb();
		const tripId = await createTrip(db, "Large claim trip");
		const receiptId = await createReceipt(db, tripId);
		const itemId = await createReceiptItem(db, receiptId, "Large item");
		const memberIds: string[] = [];
		for (let index = 0; index < 101; index += 1) {
			memberIds.push(
				await addMember(db, {
					tripId,
					principalId: null,
					displayName: `Member ${index}`,
				}),
			);
		}

		expect(await checkItemClaimIntegrity(db, { itemId, memberIds })).toEqual({
			ok: true,
			itemId,
			tripId,
			memberIds,
		});
	});

	it("rejects a claim whose member belongs to another trip", async () => {
		const db = makeDb();
		const claimant = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const outsider = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Claim trip");
		const otherTripId = await createTrip(db, "Other trip");
		const claimantMemberId = await addMember(db, {
			tripId,
			principalId: claimant.id,
			displayName: "Claimant",
		});
		const outsiderMemberId = await addMember(db, {
			tripId: otherTripId,
			principalId: outsider.id,
			displayName: "Outsider",
		});
		const receiptId = await createReceipt(db, tripId);
		const itemId = await createReceiptItem(db, receiptId, "Coffee");

		expect(
			await checkItemClaimIntegrity(db, {
				itemId,
				memberIds: [claimantMemberId, outsiderMemberId],
			}),
		).toEqual({
			ok: false,
			reason: "member_not_in_trip",
			memberId: outsiderMemberId,
		});
	});

	it("rejects a missing item or member", async () => {
		const db = makeDb();
		const tripId = await createTrip(db, "Claim trip");
		const receiptId = await createReceipt(db, tripId);
		const itemId = await createReceiptItem(db, receiptId, "Coffee");
		const missingMemberId = testId("missing");

		expect(
			await checkItemClaimIntegrity(db, {
				itemId: testId("missing"),
				memberIds: [],
			}),
		).toEqual({ ok: false, reason: "item_not_found" });

		expect(
			await checkItemClaimIntegrity(db, {
				itemId,
				memberIds: [missingMemberId],
			}),
		).toEqual({
			ok: false,
			reason: "member_not_found",
			memberId: missingMemberId,
		});
	});
});

describe("settlement integrity", () => {
	it("accepts same-trip members and rejects cross-trip or invalid references", async () => {
		const db = makeDb();
		const principalA = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const principalB = await createGuestPrincipal(db, {
			id: testId("prn"),
			now,
		});
		const tripId = await createTrip(db, "Settlement trip");
		const otherTripId = await createTrip(db, "Other trip");
		const fromMemberId = await addMember(db, {
			tripId,
			principalId: principalA.id,
			displayName: "From",
		});
		const toMemberId = await addMember(db, {
			tripId,
			principalId: principalB.id,
			displayName: "To",
		});
		const outsiderMemberId = await addMember(db, {
			tripId: otherTripId,
			principalId: principalB.id,
			displayName: "Outsider",
		});
		const missingMemberId = testId("missing");

		expect(
			await checkSettlementIntegrity(db, {
				tripId,
				fromMemberId,
				toMemberId,
			}),
		).toEqual({ ok: true, tripId });

		expect(
			await checkSettlementIntegrity(db, {
				tripId,
				fromMemberId,
				toMemberId: outsiderMemberId,
			}),
		).toEqual({
			ok: false,
			reason: "member_not_in_trip",
			memberId: outsiderMemberId,
		});

		expect(
			await checkSettlementIntegrity(db, {
				tripId,
				fromMemberId: outsiderMemberId,
				toMemberId,
			}),
		).toEqual({
			ok: false,
			reason: "member_not_in_trip",
			memberId: outsiderMemberId,
		});

		expect(
			await checkSettlementIntegrity(db, {
				tripId,
				fromMemberId,
				toMemberId: fromMemberId,
			}),
		).toEqual({ ok: false, reason: "members_identical" });

		expect(
			await checkSettlementIntegrity(db, {
				tripId,
				fromMemberId,
				toMemberId: missingMemberId,
			}),
		).toEqual({
			ok: false,
			reason: "member_not_found",
			memberId: missingMemberId,
		});

		expect(
			await checkSettlementIntegrity(db, {
				tripId: testId("missing"),
				fromMemberId,
				toMemberId,
			}),
		).toEqual({ ok: false, reason: "trip_not_found" });
	});
});
