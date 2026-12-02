import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import { type Database, tripMembers, trips } from "@fairshare/db";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { requireTripHost, requireTripMember } from "../src/auth/authorization";
import {
	createTestApp,
	exchangeRequest,
	readExchange,
	requireToken,
	signSupabaseToken,
} from "./auth-helpers";

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

describe("membership authorization", () => {
	it("requires membership and host rights per trip", async () => {
		const db = makeDb();
		const app = createTestApp({
			exchangeRateLimit: { limit: 100, windowMs: 60_000 },
		});
		app.get("/test/trips/:tripId/member", async (c) => {
			const access = await requireTripMember(c, c.req.param("tripId"));
			return c.json({ memberId: access.member.id });
		});
		app.get("/test/trips/:tripId/host", async (c) => {
			const access = await requireTripHost(c, c.req.param("tripId"));
			return c.json({ memberId: access.member.id });
		});

		async function createSession(): Promise<{
			principalId: string;
			token: string;
		}> {
			const response = await app.request(
				"/auth/exchange",
				exchangeRequest(await signSupabaseToken()).init,
				env,
			);
			const body = await readExchange(response);
			return {
				principalId: body.principal.id,
				token: requireToken(body),
			};
		}

		const host = await createSession();
		const member = await createSession();
		const removed = await createSession();
		const outsider = await createSession();

		const tripId = crypto.randomUUID();
		const now = new Date();
		await db.insert(trips).values({
			id: tripId,
			name: "Authorization trip",
			currency: "EUR",
			joinCode: "AUTH01",
			createdAt: now,
		});
		const hostMemberId = crypto.randomUUID();
		const memberId = crypto.randomUUID();
		await db.insert(tripMembers).values([
			{
				id: hostMemberId,
				tripId,
				principalId: host.principalId,
				displayName: "Host",
				isHost: true,
				joinedAt: now,
			},
			{
				id: memberId,
				tripId,
				principalId: member.principalId,
				displayName: "Member",
				isHost: false,
				joinedAt: now,
			},
			{
				id: crypto.randomUUID(),
				tripId,
				principalId: removed.principalId,
				displayName: "Removed",
				isHost: false,
				joinedAt: now,
				removedAt: now,
			},
		]);

		const memberAccess = await app.request(
			`/test/trips/${tripId}/member`,
			{ headers: { Authorization: `Bearer ${member.token}` } },
			env,
		);
		expect(memberAccess.status).toBe(200);
		expect(await memberAccess.json()).toEqual({ memberId });

		const hostAccess = await app.request(
			`/test/trips/${tripId}/member`,
			{ headers: { Authorization: `Bearer ${host.token}` } },
			env,
		);
		expect(hostAccess.status).toBe(200);
		expect(await hostAccess.json()).toEqual({ memberId: hostMemberId });

		const outsiderAccess = await app.request(
			`/test/trips/${tripId}/member`,
			{ headers: { Authorization: `Bearer ${outsider.token}` } },
			env,
		);
		expect(outsiderAccess.status).toBe(404);

		const removedAccess = await app.request(
			`/test/trips/${tripId}/member`,
			{ headers: { Authorization: `Bearer ${removed.token}` } },
			env,
		);
		expect(removedAccess.status).toBe(404);

		const anonymousAccess = await app.request(
			`/test/trips/${tripId}/member`,
			{},
			env,
		);
		expect(anonymousAccess.status).toBe(401);

		const nonHostAdmin = await app.request(
			`/test/trips/${tripId}/host`,
			{ headers: { Authorization: `Bearer ${member.token}` } },
			env,
		);
		expect(nonHostAdmin.status).toBe(403);

		const hostAdmin = await app.request(
			`/test/trips/${tripId}/host`,
			{ headers: { Authorization: `Bearer ${host.token}` } },
			env,
		);
		expect(hostAdmin.status).toBe(200);

		const outsiderAdmin = await app.request(
			`/test/trips/${tripId}/host`,
			{ headers: { Authorization: `Bearer ${outsider.token}` } },
			env,
		);
		expect(outsiderAdmin.status).toBe(404);

		const malformedTripId = await app.request(
			`/test/trips/${"x".repeat(200)}/member`,
			{ headers: { Authorization: `Bearer ${member.token}` } },
			env,
		);
		expect(malformedTripId.status).toBe(404);
	});

	it("rejects an unauthenticated host check", async () => {
		const app = createTestApp();
		app.get("/test/trips/:tripId/host", async (c) => {
			await requireTripHost(c, c.req.param("tripId"));
			return c.json({ ok: true });
		});

		const response = await app.request(
			`/test/trips/${crypto.randomUUID()}/host`,
			{},
			env,
		);
		expect(response.status).toBe(401);
	});
});
