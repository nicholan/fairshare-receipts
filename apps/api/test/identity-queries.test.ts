import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	accounts,
	attachIdentity,
	countActiveSessions,
	createAccountPrincipal,
	createGuestPrincipal,
	type Database,
	deleteExpiredSessions,
	findIdentity,
	findSessionByTokenHash,
	getPrincipal,
	markIdentityDeleted,
	markPrincipalDeleted,
	mergeGuestIntoAccount,
	principalMerges,
	revokeSession,
	tripMembers,
	trips,
	upgradeGuestToAccount,
	upsertSession,
} from "@fairshare/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

const now = new Date("2026-12-02T10:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let nextId = 0;
function testId(prefix: string): string {
	nextId += 1;
	return `${prefix}_${nextId}`;
}

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

function daysFromNow(days: number): Date {
	return new Date(now.getTime() + days * DAY_MS);
}

describe("identity queries", () => {
	it("creates and reads a guest principal", async () => {
		const db = makeDb();
		const id = testId("guest");

		const created = await createGuestPrincipal(db, { id, now });

		expect(created).toMatchObject({ id, kind: "guest" });
		expect(await getPrincipal(db, id)).toMatchObject({ id, kind: "guest" });
	});

	it("links an identity, rejects duplicates, and tombstones it", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const subject = testId("subject");

		const identity = await attachIdentity(db, {
			id: testId("identity"),
			principalId: principal.id,
			provider: "supabase",
			subject,
			now,
		});

		expect(identity).toMatchObject({ principalId: principal.id, subject });
		expect(await findIdentity(db, "supabase", subject)).toMatchObject({
			identity: { id: identity.id },
			principal: { id: principal.id },
		});

		await expect(
			attachIdentity(db, {
				id: testId("identity"),
				principalId: principal.id,
				provider: "supabase",
				subject,
				now,
			}),
		).rejects.toThrow();

		expect(
			await markIdentityDeleted(db, {
				provider: "supabase",
				subject,
				deletedAt: now,
			}),
		).toBe(true);
		const tombstoned = await findIdentity(db, "supabase", subject);
		expect(tombstoned?.identity.deletedAt).toEqual(now);
	});

	it("upgrades a guest in place and creates the account row", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});

		const upgraded = await upgradeGuestToAccount(db, {
			principalId: principal.id,
			email: "person@example.com",
			now,
		});

		expect(upgraded).toMatchObject({ id: principal.id, kind: "account" });
		const [account] = await db
			.select()
			.from(accounts)
			.where(eq(accounts.principalId, principal.id));
		expect(account?.email).toBe("person@example.com");
	});

	it("rotates a session for the same Supabase session id", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const supabaseSessionId = testId("supabase-session");
		const firstId = testId("session");

		const first = await upsertSession(db, {
			id: firstId,
			principalId: principal.id,
			tokenHash: testId("hash"),
			supabaseSessionId,
			createdAt: now,
			lastSeenAt: now,
			expiresAt: daysFromNow(30),
			absoluteExpiresAt: daysFromNow(90),
		});
		const firstHash = first.tokenHash;

		const second = await upsertSession(db, {
			id: testId("session"),
			principalId: principal.id,
			tokenHash: testId("hash"),
			supabaseSessionId,
			createdAt: now,
			lastSeenAt: now,
			expiresAt: daysFromNow(31),
			absoluteExpiresAt: daysFromNow(90),
		});

		expect(second.id).toBe(firstId);
		expect(await findSessionByTokenHash(db, firstHash)).toBeNull();
		expect(await findSessionByTokenHash(db, second.tokenHash)).not.toBeNull();
		expect(
			await countActiveSessions(db, { principalId: principal.id, now }),
		).toBe(1);

		expect(
			await revokeSession(db, { sessionId: firstId, revokedAt: now }),
		).toBe(true);
		expect(
			await countActiveSessions(db, { principalId: principal.id, now }),
		).toBe(0);
		expect(
			await revokeSession(db, { sessionId: firstId, revokedAt: now }),
		).toBe(false);
	});

	it("deletes expired and revoked sessions", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const expiredId = testId("session");
		const revokedId = testId("session");

		await upsertSession(db, {
			id: expiredId,
			principalId: principal.id,
			tokenHash: testId("hash"),
			createdAt: daysFromNow(-10),
			lastSeenAt: daysFromNow(-10),
			expiresAt: daysFromNow(-1),
			absoluteExpiresAt: daysFromNow(-1),
		});
		await upsertSession(db, {
			id: revokedId,
			principalId: principal.id,
			tokenHash: testId("hash"),
			createdAt: now,
			lastSeenAt: now,
			expiresAt: daysFromNow(30),
			absoluteExpiresAt: daysFromNow(90),
		});
		await revokeSession(db, { sessionId: revokedId, revokedAt: now });

		const deleted = await deleteExpiredSessions(db, now);
		expect(deleted).toContain(expiredId);
		expect(deleted).toContain(revokedId);
		expect(deleted).not.toContain("missing_session");
	});

	it("marks a principal deleted once", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});

		expect(
			await markPrincipalDeleted(db, {
				principalId: principal.id,
				deletedAt: now,
			}),
		).toBe(true);
		expect(
			await markPrincipalDeleted(db, {
				principalId: principal.id,
				deletedAt: now,
			}),
		).toBe(false);
		expect((await getPrincipal(db, principal.id))?.deletedAt).toEqual(now);
	});
});

describe("guest merge", () => {
	it("moves non-conflicting memberships and marks conflicts", async () => {
		const db = makeDb();
		const guest = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const account = await createAccountPrincipal(db, {
			id: testId("account"),
			now,
		});

		const sharedTripId = testId("trip");
		const guestOnlyTripId = testId("trip");
		const removedTripId = testId("trip");
		await db.insert(trips).values([
			{
				id: sharedTripId,
				name: "Shared trip",
				currency: "EUR",
				joinCode: `S${testId("code")}`,
				createdAt: now,
			},
			{
				id: guestOnlyTripId,
				name: "Guest trip",
				currency: "EUR",
				joinCode: `G${testId("code")}`,
				createdAt: now,
			},
			{
				id: removedTripId,
				name: "Removed trip",
				currency: "EUR",
				joinCode: `R${testId("code")}`,
				createdAt: now,
			},
		]);

		const guestOnlyMemberId = testId("member");
		const guestConflictMemberId = testId("member");
		const accountMemberId = testId("member");
		await db.insert(tripMembers).values([
			{
				id: guestOnlyMemberId,
				tripId: guestOnlyTripId,
				principalId: guest.id,
				displayName: "Guest",
				isHost: false,
				joinedAt: now,
			},
			{
				id: guestConflictMemberId,
				tripId: sharedTripId,
				principalId: guest.id,
				displayName: "Guest",
				isHost: false,
				joinedAt: now,
			},
			{
				id: accountMemberId,
				tripId: sharedTripId,
				principalId: account.id,
				displayName: "Account",
				isHost: true,
				joinedAt: now,
			},
			{
				id: testId("member"),
				tripId: removedTripId,
				principalId: guest.id,
				displayName: "Former guest",
				isHost: false,
				joinedAt: now,
				removedAt: now,
			},
		]);

		const result = await mergeGuestIntoAccount(db, {
			guestPrincipalId: guest.id,
			accountPrincipalId: account.id,
			now,
		});

		expect(result.movedMemberIds).toEqual([guestOnlyMemberId]);
		expect(result.conflictMemberIds).toEqual([guestConflictMemberId]);

		const removedMembership = (
			await db
				.select()
				.from(tripMembers)
				.where(eq(tripMembers.tripId, removedTripId))
		)[0];
		expect(removedMembership?.principalId).toBe(guest.id);
		expect(removedMembership?.removedAt).toEqual(now);

		const [moved] = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, guestOnlyMemberId));
		expect(moved?.principalId).toBe(account.id);

		const [conflict] = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, guestConflictMemberId));
		expect(conflict?.principalId).toBe(guest.id);
		expect(conflict?.mergedIntoMemberId).toBe(accountMemberId);

		const [audit] = await db
			.select()
			.from(principalMerges)
			.where(eq(principalMerges.guestPrincipalId, guest.id));
		expect(audit?.accountPrincipalId).toBe(account.id);

		expect(
			await mergeGuestIntoAccount(db, {
				guestPrincipalId: guest.id,
				accountPrincipalId: account.id,
				now,
			}),
		).toEqual({ movedMemberIds: [], conflictMemberIds: [] });
	});
});
