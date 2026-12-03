import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	attachIdentity,
	consumeRateLimit,
	createAccountPrincipal,
	createGuestPrincipal,
	type Database,
	deleteRateLimitsBefore,
	findTripAccess,
	getAccount,
	rateLimits,
	revokeSession,
	revokeSessionsBeyondLimit,
	sessions,
	syncAccountContact,
	touchSession,
	tripMembers,
	trips,
	upsertSession,
} from "@fairshare/db";
import { and, eq, isNull } from "drizzle-orm";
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

describe("account helpers", () => {
	it("reads the account and syncs a verified contact", async () => {
		const db = makeDb();
		const principal = await createAccountPrincipal(db, {
			id: testId("account"),
			email: null,
			now,
		});
		const subject = testId("subject");
		await attachIdentity(db, {
			id: testId("identity"),
			principalId: principal.id,
			provider: "supabase",
			subject,
			now,
		});

		expect((await getAccount(db, principal.id))?.email).toBeNull();

		await syncAccountContact(db, {
			principalId: principal.id,
			provider: "supabase",
			subject,
			email: "person@example.com",
			emailVerifiedAt: now,
			now,
		});

		const account = await getAccount(db, principal.id);
		expect(account?.email).toBe("person@example.com");
		expect(account?.emailVerifiedAt).toEqual(now);
		expect(account?.updatedAt).toEqual(now);
	});
});

describe("session pruning and touch", () => {
	it("keeps the newest sessions and revokes the excess", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});

		const sessionIds: string[] = [];
		for (let index = 0; index < 4; index += 1) {
			const id = testId("session");
			sessionIds.push(id);
			await upsertSession(db, {
				id,
				principalId: principal.id,
				tokenHash: testId("hash"),
				supabaseSessionId: testId("supabase-session"),
				createdAt: new Date(now.getTime() + index * 1000),
				lastSeenAt: new Date(now.getTime() + index * 1000),
				expiresAt: new Date(now.getTime() + 30 * DAY_MS),
				absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
			});
		}

		const revoked = await revokeSessionsBeyondLimit(db, {
			principalId: principal.id,
			keep: 2,
			now,
		});

		expect(revoked).toHaveLength(2);
		expect(revoked).toEqual(
			expect.arrayContaining([sessionIds[0], sessionIds[1]]),
		);
	});

	it("never prunes the protected newly issued session", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const sessionIds = ["s1", "s2", "s3"];

		for (const id of sessionIds) {
			await upsertSession(db, {
				id,
				principalId: principal.id,
				tokenHash: testId("hash"),
				supabaseSessionId: testId("supabase-session"),
				createdAt: now,
				lastSeenAt: now,
				expiresAt: new Date(now.getTime() + 30 * DAY_MS),
				absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
			});
		}

		const revoked = await revokeSessionsBeyondLimit(db, {
			principalId: principal.id,
			keep: 2,
			now,
			protectedSessionId: "s1",
		});

		expect(revoked).toEqual(["s2"]);
		const remaining = await db
			.select({ id: sessions.id })
			.from(sessions)
			.where(
				and(eq(sessions.principalId, principal.id), isNull(sessions.revokedAt)),
			);
		expect(remaining.map((row) => row.id).sort()).toEqual(["s1", "s3"]);
	});

	it("does not touch a revoked session", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const session = await upsertSession(db, {
			id: testId("session"),
			principalId: principal.id,
			tokenHash: testId("hash"),
			createdAt: now,
			lastSeenAt: now,
			expiresAt: new Date(now.getTime() + 30 * DAY_MS),
			absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
		});
		await revokeSession(db, { sessionId: session.id, revokedAt: now });

		expect(
			await touchSession(db, {
				sessionId: session.id,
				lastSeenAt: new Date(now.getTime() + DAY_MS),
				expiresAt: new Date(now.getTime() + 31 * DAY_MS),
			}),
		).toBe(false);
	});
});

describe("rate limit counters", () => {
	it("increments per key and window, and deletes old windows", async () => {
		const db = makeDb();
		const oldWindow = new Date(now.getTime() - DAY_MS);
		const currentWindow = new Date(now.getTime());

		expect(
			await consumeRateLimit(db, {
				key: "exchange:hash:1",
				windowStart: currentWindow,
			}),
		).toBe(1);
		expect(
			await consumeRateLimit(db, {
				key: "exchange:hash:1",
				windowStart: currentWindow,
			}),
		).toBe(2);
		expect(
			await consumeRateLimit(db, {
				key: "exchange:hash:2",
				windowStart: currentWindow,
			}),
		).toBe(1);

		await consumeRateLimit(db, {
			key: "exchange:old:1",
			windowStart: oldWindow,
		});

		expect(await deleteRateLimitsBefore(db, oldWindow)).toBe(1);
		const remaining = await db.select().from(rateLimits);
		expect(remaining).toHaveLength(2);
		expect(
			remaining.every(
				(row) => row.windowStart.getTime() >= currentWindow.getTime(),
			),
		).toBe(true);
	});
});

describe("trip membership lookup", () => {
	it("returns active access only", async () => {
		const db = makeDb();
		const member = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const removed = await createGuestPrincipal(db, {
			id: testId("guest"),
			now,
		});
		const tripId = testId("trip");
		await db.insert(trips).values({
			id: tripId,
			name: "Lookup trip",
			currency: "EUR",
			joinCode: "LOOKUP",
			createdAt: now,
		});
		const memberId = testId("member");
		await db.insert(tripMembers).values([
			{
				id: memberId,
				tripId,
				principalId: member.id,
				displayName: "Member",
				isHost: false,
				joinedAt: now,
			},
			{
				id: testId("member"),
				tripId,
				principalId: removed.id,
				displayName: "Removed",
				isHost: false,
				joinedAt: now,
				removedAt: now,
			},
		]);

		const access = await findTripAccess(db, {
			tripId,
			principalId: member.id,
		});
		expect(access?.trip.id).toBe(tripId);
		expect(access?.member.id).toBe(memberId);

		expect(
			await findTripAccess(db, { tripId, principalId: removed.id }),
		).toBeNull();
		expect(
			await findTripAccess(db, {
				tripId,
				principalId: testId("unknown"),
			}),
		).toBeNull();
	});
});

describe("rate limit schema", () => {
	it("stores the hashed key with its window", async () => {
		const db = makeDb();
		await consumeRateLimit(db, {
			key: "auth.exchange:abc:1",
			windowStart: now,
		});
		const [row] = await db
			.select()
			.from(rateLimits)
			.where(and(eq(rateLimits.key, "auth.exchange:abc:1")));
		expect(row?.count).toBe(1);
		expect(row?.windowStart).toEqual(now);
	});
});
