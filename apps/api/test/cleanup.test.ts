import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	consumeRateLimit,
	createGuestDeviceToken,
	createGuestPrincipal,
	type Database,
	guestDeviceTokens,
	rateLimits,
	sessions,
	upsertSession,
} from "@fairshare/db";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { runCleanup } from "../src/cleanup";

const now = new Date("2026-12-03T12:00:00Z");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

describe("scheduled cleanup", () => {
	it("deletes expired and revoked sessions and old rate-limit windows", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: crypto.randomUUID(),
			now,
		});
		const activeId = crypto.randomUUID();
		const expiredId = crypto.randomUUID();
		const revokedId = crypto.randomUUID();

		await upsertSession(db, {
			id: activeId,
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			supabaseSessionId: crypto.randomUUID(),
			createdAt: now,
			lastSeenAt: now,
			expiresAt: new Date(now.getTime() + DAY_MS),
			absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
		});
		await upsertSession(db, {
			id: expiredId,
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			supabaseSessionId: crypto.randomUUID(),
			createdAt: new Date(now.getTime() - 2 * DAY_MS),
			lastSeenAt: new Date(now.getTime() - 2 * DAY_MS),
			expiresAt: new Date(now.getTime() - HOUR_MS),
			absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
		});
		await upsertSession(db, {
			id: revokedId,
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			supabaseSessionId: crypto.randomUUID(),
			createdAt: now,
			lastSeenAt: now,
			expiresAt: new Date(now.getTime() + DAY_MS),
			absoluteExpiresAt: new Date(now.getTime() + 90 * DAY_MS),
		});
		await db
			.update(sessions)
			.set({ revokedAt: new Date(now.getTime() - HOUR_MS) })
			.where(eq(sessions.id, revokedId));

		await consumeRateLimit(db, {
			key: "auth.exchange:old:1",
			windowStart: new Date(now.getTime() - 2 * DAY_MS),
		});
		await consumeRateLimit(db, {
			key: "auth.exchange:new:2",
			windowStart: now,
		});

		const result = await runCleanup(db, now);

		expect(result.deletedSessions).toBe(2);
		expect(result.deletedRateLimits).toBe(1);

		const remainingSessions = await db
			.select({ id: sessions.id })
			.from(sessions)
			.where(inArray(sessions.id, [activeId, expiredId, revokedId]));
		expect(remainingSessions.map((row) => row.id)).toEqual([activeId]);

		const remainingRateLimits = await db
			.select({ key: rateLimits.key })
			.from(rateLimits);
		expect(remainingRateLimits.map((row) => row.key)).toEqual([
			"auth.exchange:new:2",
		]);
	});

	it("deletes used and expired guest device tokens", async () => {
		const db = makeDb();
		const principal = await createGuestPrincipal(db, {
			id: crypto.randomUUID(),
			now,
		});
		const expired = await createGuestDeviceToken(db, {
			id: crypto.randomUUID(),
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			now: new Date(now.getTime() - 2 * HOUR_MS),
			expiresAt: new Date(now.getTime() - HOUR_MS),
		});
		const used = await createGuestDeviceToken(db, {
			id: crypto.randomUUID(),
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			now,
			expiresAt: new Date(now.getTime() + HOUR_MS),
		});
		const active = await createGuestDeviceToken(db, {
			id: crypto.randomUUID(),
			principalId: principal.id,
			tokenHash: crypto.randomUUID(),
			now,
			expiresAt: new Date(now.getTime() + HOUR_MS),
		});

		const result = await runCleanup(db, now);
		expect(result.deletedGuestDeviceTokens).toBe(2);

		const remaining = await db
			.select({ id: guestDeviceTokens.id })
			.from(guestDeviceTokens);
		expect(remaining).toEqual([{ id: active.id }]);
		expect(remaining.map((row) => row.id)).not.toContain(expired.id);
		expect(remaining.map((row) => row.id)).not.toContain(used.id);
	});
});
