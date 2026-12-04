import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	accounts,
	authIdentities,
	countActiveSessions,
	type Database,
	findSessionByTokenHash,
	markIdentityDeleted,
	markPrincipalDeleted,
	principals,
	sessions,
	tripMembers,
	trips,
} from "@fairshare/db";
import { authSessionResponseSchema } from "@fairshare/shared";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { describe, expect, it } from "vitest";

import { requireAuthContext } from "../src/auth/middleware";
import { hashSessionToken } from "../src/auth/tokens";
import {
	createTestApp,
	exchangeRequest,
	readError,
	readExchange,
	requireSessionIdCookie,
	requireToken,
	sessionRequest,
	signSupabaseToken,
	TEST_CLIENT_IP,
	TEST_WEB_ORIGIN,
} from "./auth-helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

let nextJoinCode = 0;
function joinCode(): string {
	nextJoinCode += 1;
	return `T${nextJoinCode.toString(36).toUpperCase().padStart(5, "0")}`;
}

async function insertTripWithMembers(
	db: Database,
	input: {
		readonly members: readonly {
			readonly principalId: string;
			readonly displayName: string;
			readonly isHost?: boolean;
			readonly removedAt?: Date;
		}[];
	},
): Promise<{ tripId: string; memberIds: string[] }> {
	const tripId = crypto.randomUUID();
	const now = new Date();
	await db.insert(trips).values({
		id: tripId,
		name: "Test trip",
		currency: "EUR",
		joinCode: joinCode(),
		createdAt: now,
	});
	const memberIds = input.members.map(() => crypto.randomUUID());
	await db.insert(tripMembers).values(
		input.members.map((member, index) => ({
			id: memberIds[index] ?? crypto.randomUUID(),
			tripId,
			principalId: member.principalId,
			displayName: member.displayName,
			isHost: member.isHost ?? false,
			joinedAt: now,
			removedAt: member.removedAt ?? null,
		})),
	);
	return { tripId, memberIds };
}

describe("POST /auth/exchange", () => {
	it("creates a guest principal and a bearer session", async () => {
		const app = createTestApp();
		const subject = crypto.randomUUID();
		const sessionId = crypto.randomUUID();
		const token = await signSupabaseToken({ sub: subject, sessionId });

		const response = await app.request(
			"/auth/exchange",
			exchangeRequest(token).init,
			env,
		);

		expect(response.status).toBe(200);
		expect(response.headers.get("Set-Cookie")).toBeNull();
		const body = await readExchange(response);
		expect(body.principal.kind).toBe("guest");
		expect(body.merge).toBeNull();

		const localToken = requireToken(body);
		expect(localToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

		const db = makeDb();
		const stored = await findSessionByTokenHash(
			db,
			await hashSessionToken(localToken),
		);
		expect(stored?.principal.id).toBe(body.principal.id);
		expect(stored?.session.supabaseSessionId).toBe(sessionId);

		// The raw token must never be stored.
		expect(
			await db
				.select()
				.from(sessions)
				.where(eq(sessions.tokenHash, localToken)),
		).toHaveLength(0);

		const identity = await db
			.select()
			.from(authIdentities)
			.where(eq(authIdentities.subject, subject));
		expect(identity[0]?.provider).toBe("supabase");
		expect(identity[0]?.principalId).toBe(body.principal.id);

		const idleExpiry = new Date(body.session.expiresAt).getTime();
		const absoluteExpiry = new Date(body.session.absoluteExpiresAt).getTime();
		expect(idleExpiry).toBeGreaterThan(Date.now() + 29 * DAY_MS);
		expect(absoluteExpiry).toBeGreaterThan(Date.now() + 89 * DAY_MS);
		expect(absoluteExpiry).toBeGreaterThan(idleExpiry);
	});

	it("sets the hardened web session cookie for cookie transport", async () => {
		const app = createTestApp();
		const token = await signSupabaseToken();

		const response = await app.request(
			"/auth/exchange",
			exchangeRequest(token, { transport: "cookie" }).init,
			env,
		);

		expect(response.status).toBe(200);
		const setCookie = response.headers.get("Set-Cookie") ?? "";
		expect(setCookie).toContain("__Host-fairshare_session=");
		expect(setCookie).toContain("Path=/");
		expect(setCookie).toContain("Max-Age=7776000");
		expect(setCookie.toLowerCase()).toContain("httponly");
		expect(setCookie.toLowerCase()).toContain("secure");
		expect(setCookie.toLowerCase()).toContain("samesite=lax");
		expect(setCookie).not.toContain("Domain=");

		const body = await readExchange(response);
		expect(body.token).toBeUndefined();

		const cookie = requireSessionIdCookie(response);
		const sessionResponse = await app.request(
			"/auth/session",
			sessionRequest(cookie, true),
			env,
		);
		expect(sessionResponse.status).toBe(200);
	});

	it("rotates the local session for a repeated Supabase session", async () => {
		const app = createTestApp();
		const subject = crypto.randomUUID();
		const sessionId = crypto.randomUUID();

		const first = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject, sessionId }))
				.init,
			env,
		);
		const firstBody = await readExchange(first);
		const firstToken = requireToken(firstBody);
		const firstStored = await findSessionByTokenHash(
			makeDb(),
			await hashSessionToken(firstToken),
		);

		const second = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject, sessionId }))
				.init,
			env,
		);
		const secondBody = await readExchange(second);
		const secondToken = requireToken(secondBody);

		expect(secondBody.principal.id).toBe(firstBody.principal.id);
		expect(secondToken).not.toBe(firstToken);

		const secondStored = await findSessionByTokenHash(
			makeDb(),
			await hashSessionToken(secondToken),
		);
		expect(secondStored?.session.id).toBe(firstStored?.session.id);
		expect(
			await findSessionByTokenHash(
				makeDb(),
				await hashSessionToken(firstToken),
			),
		).toBeNull();

		expect(
			(await app.request("/auth/session", sessionRequest(firstToken), env))
				.status,
		).toBe(401);
		expect(
			(await app.request("/auth/session", sessionRequest(secondToken), env))
				.status,
		).toBe(200);
	});

	it("issues a fresh session when re-exchanging after logout", async () => {
		const app = createTestApp();
		const subject = crypto.randomUUID();
		const sessionId = crypto.randomUUID();

		const first = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject, sessionId }))
				.init,
			env,
		);
		const firstToken = requireToken(await readExchange(first));
		const firstStored = await findSessionByTokenHash(
			makeDb(),
			await hashSessionToken(firstToken),
		);

		const logout = await app.request(
			"/auth/logout",
			{ method: "POST", headers: { Authorization: `Bearer ${firstToken}` } },
			env,
		);
		expect(logout.status).toBe(204);

		const second = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject, sessionId }))
				.init,
			env,
		);
		expect(second.status).toBe(200);
		const secondToken = requireToken(await readExchange(second));
		const secondStored = await findSessionByTokenHash(
			makeDb(),
			await hashSessionToken(secondToken),
		);

		expect(secondStored?.session.id).not.toBe(firstStored?.session.id);
		expect(
			(await app.request("/auth/session", sessionRequest(secondToken), env))
				.status,
		).toBe(200);
	});

	it("upgrades a guest in place and keeps memberships", async () => {
		const app = createTestApp();
		const db = makeDb();
		const subject = crypto.randomUUID();

		const guestResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({ sub: subject, isAnonymous: true }),
			).init,
			env,
		);
		const guestBody = await readExchange(guestResponse);
		const guestToken = requireToken(guestBody);
		expect(guestBody.principal.kind).toBe("guest");

		const { tripId, memberIds } = await insertTripWithMembers(db, {
			members: [
				{
					principalId: guestBody.principal.id,
					displayName: "Guest",
					isHost: true,
				},
			],
		});

		const upgradeResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: subject,
					isAnonymous: false,
					email: "person@example.com",
					emailVerified: true,
				}),
				{ sessionToken: guestToken },
			).init,
			env,
		);
		const upgradeBody = await readExchange(upgradeResponse);

		expect(upgradeResponse.status).toBe(200);
		expect(upgradeBody.principal.id).toBe(guestBody.principal.id);
		expect(upgradeBody.principal.kind).toBe("account");

		const principal = await db
			.select()
			.from(principals)
			.where(eq(principals.id, guestBody.principal.id));
		expect(principal[0]?.kind).toBe("account");

		const account = await db
			.select()
			.from(accounts)
			.where(eq(accounts.principalId, guestBody.principal.id));
		expect(account[0]?.email).toBe("person@example.com");

		const membership = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, memberIds[0] ?? "missing"));
		expect(membership[0]?.tripId).toBe(tripId);
		expect(membership[0]?.principalId).toBe(guestBody.principal.id);

		// The guest credential was rotated on the privilege change.
		expect(
			(await app.request("/auth/session", sessionRequest(guestToken), env))
				.status,
		).toBe(401);
	});

	it("absorbs a guest session into an existing account and reports conflicts", async () => {
		const app = createTestApp();
		const db = makeDb();
		const accountSubject = crypto.randomUUID();
		const guestSubject = crypto.randomUUID();

		const accountResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: accountSubject,
					isAnonymous: false,
					email: "account@example.com",
					emailVerified: true,
				}),
			).init,
			env,
		);
		const accountBody = await readExchange(accountResponse);

		const guestResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: guestSubject,
					isAnonymous: true,
				}),
			).init,
			env,
		);
		const guestBody = await readExchange(guestResponse);
		const guestToken = requireToken(guestBody);

		const guestOnly = await insertTripWithMembers(db, {
			members: [
				{
					principalId: guestBody.principal.id,
					displayName: "Guest",
				},
			],
		});
		const conflicting = await insertTripWithMembers(db, {
			members: [
				{
					principalId: guestBody.principal.id,
					displayName: "Guest",
				},
				{
					principalId: accountBody.principal.id,
					displayName: "Account",
					isHost: true,
				},
			],
		});

		const mergeResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: accountSubject,
					isAnonymous: false,
					email: "account@example.com",
					emailVerified: true,
				}),
				{ sessionToken: guestToken },
			).init,
			env,
		);
		const mergeBody = await readExchange(mergeResponse);

		expect(mergeResponse.status).toBe(200);
		expect(mergeBody.principal.id).toBe(accountBody.principal.id);
		expect(mergeBody.merge).toEqual({
			movedMemberIds: [guestOnly.memberIds[0]],
			conflictMemberIds: [conflicting.memberIds[0]],
		});

		const movedMember = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, guestOnly.memberIds[0] ?? "missing"));
		expect(movedMember[0]?.principalId).toBe(accountBody.principal.id);

		const conflictMember = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, conflicting.memberIds[0] ?? "missing"));
		expect(conflictMember[0]?.principalId).toBe(guestBody.principal.id);
		expect(conflictMember[0]?.mergedIntoMemberId).toBe(
			conflicting.memberIds[1],
		);

		// The merged guest session is revoked.
		expect(
			(await app.request("/auth/session", sessionRequest(guestToken), env))
				.status,
		).toBe(401);
	});

	it("rejects a tombstoned identity and a deleted principal", async () => {
		const app = createTestApp();
		const db = makeDb();
		const subject = crypto.randomUUID();

		const first = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject })).init,
			env,
		);
		expect(first.status).toBe(200);

		await markIdentityDeleted(db, {
			provider: "supabase",
			subject,
			deletedAt: new Date(),
		});
		const tombstoned = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: subject })).init,
			env,
		);
		expect(tombstoned.status).toBe(403);
		expect((await readError(tombstoned)).error.code).toBe("forbidden");

		const deletedSubject = crypto.randomUUID();
		const created = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: deletedSubject })).init,
			env,
		);
		const createdBody = await readExchange(created);
		await markPrincipalDeleted(db, {
			principalId: createdBody.principal.id,
			deletedAt: new Date(),
		});

		const deleted = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken({ sub: deletedSubject })).init,
			env,
		);
		expect(deleted.status).toBe(403);
	});

	it("rejects invalid tokens without revealing why", async () => {
		const app = createTestApp();
		const tokens = [
			await signSupabaseToken({ expiresInSeconds: -120 }),
			await signSupabaseToken({ issuer: "https://other.example/auth/v1" }),
			"not-a-jwt-but-long-enough-to-pass-body-validation",
		];

		for (const token of tokens) {
			const response = await app.request(
				"/auth/exchange",
				exchangeRequest(token).init,
				env,
			);
			expect(response.status).toBe(401);
			const body = await readError(response);
			expect(body.error.code).toBe("unauthorized");
			// One generic message: never distinguish expiry, signature, or issuer.
			expect(body.error.message).toBe("Access token is invalid or expired");
		}
	});

	it("validates the request body", async () => {
		const app = createTestApp();
		const invalidBodies: unknown[] = [
			{},
			{ accessToken: "short", transport: "bearer" },
			{ accessToken: "x".repeat(40), transport: "telepathy" },
		];

		for (const body of invalidBodies) {
			const response = await app.request(
				"/auth/exchange",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
				env,
			);
			expect(response.status).toBe(400);
			expect((await readError(response)).error.code).toBe("bad_request");
		}

		const malformed = await app.request(
			"/auth/exchange",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: "{",
			},
			env,
		);
		expect(malformed.status).toBe(400);
	});

	it("rejects oversized and non-JSON request bodies", async () => {
		const app = createTestApp();

		const oversized = await app.request(
			"/auth/exchange",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"CF-Connecting-IP": TEST_CLIENT_IP,
				},
				body: JSON.stringify({
					accessToken: "x".repeat(20 * 1024),
					transport: "bearer",
				}),
			},
			env,
		);
		expect(oversized.status).toBe(413);
		expect((await readError(oversized)).error.code).toBe("payload_too_large");

		const wrongType = await app.request(
			"/auth/exchange",
			{
				method: "POST",
				headers: {
					"Content-Type": "text/plain",
					"CF-Connecting-IP": TEST_CLIENT_IP,
				},
				body: JSON.stringify({
					accessToken: await signSupabaseToken(),
					transport: "bearer",
				}),
			},
			env,
		);
		expect(wrongType.status).toBe(415);
		expect((await readError(wrongType)).error.code).toBe(
			"unsupported_media_type",
		);
	});

	it("rejects cookie transport from a disallowed or missing origin", async () => {
		const app = createTestApp();
		const token = await signSupabaseToken();

		const wrongOrigin = await app.request(
			"/auth/exchange",
			exchangeRequest(token, {
				transport: "cookie",
				origin: "https://evil.example",
			}).init,
			env,
		);
		expect(wrongOrigin.status).toBe(403);
		expect(wrongOrigin.headers.get("Set-Cookie")).toBeNull();
		expect((await readError(wrongOrigin)).error.code).toBe(
			"origin_not_allowed",
		);

		const noOrigin = await app.request(
			"/auth/exchange",
			exchangeRequest(token, { transport: "cookie", origin: null }).init,
			env,
		);
		expect(noOrigin.status).toBe(403);
		expect(noOrigin.headers.get("Set-Cookie")).toBeNull();
	});

	it("rate limits exchange attempts per client IP", async () => {
		const app = createTestApp({
			exchangeRateLimit: { limit: 2, windowMs: 60_000 },
		});
		const limitedIp = "203.0.113.77";

		for (let attempt = 0; attempt < 2; attempt += 1) {
			const response = await app.request(
				"/auth/exchange",
				exchangeRequest(await signSupabaseToken(), {
					ip: limitedIp,
				}).init,
				env,
			);
			expect(response.status).toBe(200);
		}

		const limited = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				ip: limitedIp,
			}).init,
			env,
		);
		expect(limited.status).toBe(429);
		expect(limited.headers.get("Retry-After")).not.toBeNull();
		const body = await readError(limited);
		expect(body.error.code).toBe("rate_limited");
		expect(body.error.retryAfterSeconds).toBeGreaterThan(0);

		// A different IP has its own window.
		const otherIp = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				ip: "198.51.100.20",
			}).init,
			env,
		);
		expect(otherIp.status).toBe(200);
	});

	it("keeps at most ten active sessions per principal", async () => {
		const app = createTestApp({
			exchangeRateLimit: { limit: 50, windowMs: 60_000 },
		});
		const db = makeDb();
		const subject = crypto.randomUUID();
		let principalId: string | null = null;

		for (let index = 0; index < 11; index += 1) {
			const response = await app.request(
				"/auth/exchange",
				exchangeRequest(
					await signSupabaseToken({
						sub: subject,
						sessionId: crypto.randomUUID(),
					}),
				).init,
				env,
			);
			const body = await readExchange(response);
			principalId = body.principal.id;
		}

		if (principalId === null) {
			throw new Error("No principal created");
		}
		expect(
			await countActiveSessions(db, {
				principalId,
				now: new Date(),
			}),
		).toBe(10);
	});
});

describe("Supabase tokens are exchange-only", () => {
	it("does not authenticate a domain route with a Supabase access token", async () => {
		const app = createTestApp();
		app.get("/test/domain", (c) =>
			c.json({ principalId: requireAuthContext(c).principal.id }),
		);

		const supabaseToken = await signSupabaseToken();

		const supabaseAsBearer = await app.request(
			"/test/domain",
			{ headers: { Authorization: `Bearer ${supabaseToken}` } },
			env,
		);
		expect(supabaseAsBearer.status).toBe(401);
		expect((await readError(supabaseAsBearer)).error.code).toBe("unauthorized");

		const authSessionAsBearer = await app.request(
			"/auth/session",
			{ headers: { Authorization: `Bearer ${supabaseToken}` } },
			env,
		);
		expect(authSessionAsBearer.status).toBe(401);

		// The same Supabase token works only at the exchange endpoint; the
		// returned local token is what domain routes accept.
		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(supabaseToken).init,
			env,
		);
		expect(exchange.status).toBe(200);
		const localToken = requireToken(await readExchange(exchange));

		const localAsBearer = await app.request(
			"/test/domain",
			{ headers: { Authorization: `Bearer ${localToken}` } },
			env,
		);
		expect(localAsBearer.status).toBe(200);
	});
});

describe("session lifetime", () => {
	it("expires after the idle window without activity", async () => {
		let clock = new Date("2026-12-02T12:00:00Z");
		const app = createTestApp({
			now: () => clock,
			exchangeRateLimit: { limit: 100, windowMs: 60_000 },
		});
		const token = requireToken(
			await readExchange(
				await app.request(
					"/auth/exchange",
					exchangeRequest(await signSupabaseToken()).init,
					env,
				),
			),
		);

		clock = new Date(clock.getTime() + 29 * DAY_MS);
		expect(
			(await app.request("/auth/session", sessionRequest(token), env)).status,
		).toBe(200);

		// The 29-day request touches the session, so the idle window restarts.
		clock = new Date(clock.getTime() + 29 * DAY_MS);
		expect(
			(await app.request("/auth/session", sessionRequest(token), env)).status,
		).toBe(200);

		// Without a touch the idle window elapses.
		clock = new Date(clock.getTime() + 31 * DAY_MS);
		expect(
			(await app.request("/auth/session", sessionRequest(token), env)).status,
		).toBe(401);
	});

	it("never extends the 90-day absolute lifetime", async () => {
		let clock = new Date("2026-12-02T12:00:00Z");
		const app = createTestApp({
			now: () => clock,
			exchangeRateLimit: { limit: 100, windowMs: 60_000 },
		});
		const token = requireToken(
			await readExchange(
				await app.request(
					"/auth/exchange",
					exchangeRequest(await signSupabaseToken()).init,
					env,
				),
			),
		);

		for (let elapsed = 25; elapsed <= 75; elapsed += 25) {
			clock = new Date("2026-12-02T12:00:00Z");
			clock = new Date(clock.getTime() + elapsed * DAY_MS);
			expect(
				(await app.request("/auth/session", sessionRequest(token), env)).status,
			).toBe(200);
		}

		clock = new Date("2026-12-02T12:00:00Z");
		clock = new Date(clock.getTime() + 90 * DAY_MS + 1000);
		expect(
			(await app.request("/auth/session", sessionRequest(token), env)).status,
		).toBe(401);
	});

	it("writes last_seen_at at most once per day", async () => {
		let clock = new Date("2026-12-02T12:00:00Z");
		const app = createTestApp({
			now: () => clock,
			exchangeRateLimit: { limit: 100, windowMs: 60_000 },
		});
		const db = makeDb();
		const token = requireToken(
			await readExchange(
				await app.request(
					"/auth/exchange",
					exchangeRequest(await signSupabaseToken()).init,
					env,
				),
			),
		);
		const hash = await hashSessionToken(token);

		clock = new Date("2026-12-02T13:00:00Z");
		await app.request("/auth/session", sessionRequest(token), env);
		let stored = await findSessionByTokenHash(db, hash);
		expect(stored?.session.lastSeenAt).toEqual(
			new Date("2026-12-02T12:00:00Z"),
		);

		clock = new Date("2026-12-03T13:00:00Z");
		await app.request("/auth/session", sessionRequest(token), env);
		stored = await findSessionByTokenHash(db, hash);
		expect(stored?.session.lastSeenAt).toEqual(clock);
		expect(stored?.session.expiresAt).toEqual(
			new Date(clock.getTime() + 30 * DAY_MS),
		);
	});
});

describe("GET /auth/session and POST /auth/logout", () => {
	it("requires a valid local session", async () => {
		const app = createTestApp();
		expect((await app.request("/auth/session", {}, env)).status).toBe(401);
		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: "Bearer not-a-token" } },
					env,
				)
			).status,
		).toBe(401);
	});

	it("returns the principal for bearer and cookie sessions", async () => {
		const app = createTestApp();
		const cookieResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(cookieResponse);

		const cookieSession = await app.request(
			"/auth/session",
			sessionRequest(cookie, true),
			env,
		);
		expect(cookieSession.status).toBe(200);
		const parsedCookieSession = v.safeParse(
			authSessionResponseSchema,
			await cookieSession.json(),
		);
		if (!parsedCookieSession.success) {
			throw new Error("Response did not match authSessionResponseSchema");
		}
		expect(parsedCookieSession.output.principal.kind).toBe("guest");
		expect(parsedCookieSession.output.session.absoluteExpiresAt).toMatch(
			/^\d{4}-\d{2}-\d{2}T/,
		);

		const bearerResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken()).init,
			env,
		);
		const bearerToken = requireToken(await readExchange(bearerResponse));
		const bearerSession = await app.request(
			"/auth/session",
			sessionRequest(bearerToken),
			env,
		);
		expect(bearerSession.status).toBe(200);
	});

	it("revokes the session and clears the cookie on logout", async () => {
		const app = createTestApp();
		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(exchange);

		const logout = await app.request(
			"/auth/logout",
			{
				method: "POST",
				headers: {
					Cookie: `__Host-fairshare_session=${cookie}`,
					Origin: TEST_WEB_ORIGIN,
				},
			},
			env,
		);
		expect(logout.status).toBe(204);
		expect(logout.headers.get("Set-Cookie")).toContain("Max-Age=0");

		expect(
			(await app.request("/auth/session", sessionRequest(cookie, true), env))
				.status,
		).toBe(401);
	});

	it("revokes a bearer session on logout", async () => {
		const app = createTestApp();
		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken()).init,
			env,
		);
		const token = requireToken(await readExchange(exchange));

		const logout = await app.request(
			"/auth/logout",
			{ method: "POST", headers: { Authorization: `Bearer ${token}` } },
			env,
		);
		expect(logout.status).toBe(204);
		expect(
			(await app.request("/auth/session", sessionRequest(token), env)).status,
		).toBe(401);
	});

	it("revokes both credentials on a mixed cookie and bearer logout", async () => {
		const app = createTestApp();
		const cookieExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(cookieExchange);

		const bearerExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken()).init,
			env,
		);
		const bearerToken = requireToken(await readExchange(bearerExchange));

		const logout = await app.request(
			"/auth/logout",
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${bearerToken}`,
					Cookie: `__Host-fairshare_session=${cookie}`,
					Origin: TEST_WEB_ORIGIN,
				},
			},
			env,
		);
		expect(logout.status).toBe(204);

		expect(
			(await app.request("/auth/session", sessionRequest(cookie, true), env))
				.status,
		).toBe(401);
		expect(
			(await app.request("/auth/session", sessionRequest(bearerToken), env))
				.status,
		).toBe(401);
	});

	it("rejects a cookie logout without an allowed origin", async () => {
		const app = createTestApp();
		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(exchange);

		const logout = await app.request(
			"/auth/logout",
			{
				method: "POST",
				headers: { Cookie: `__Host-fairshare_session=${cookie}` },
			},
			env,
		);
		expect(logout.status).toBe(403);

		// The rejected request must not have revoked the session.
		expect(
			(await app.request("/auth/session", sessionRequest(cookie, true), env))
				.status,
		).toBe(200);
	});
});

describe("CORS", () => {
	it("allows the configured web origin with credentials", async () => {
		const app = createTestApp();
		const preflight = await app.request(
			"/auth/exchange",
			{
				method: "OPTIONS",
				headers: {
					Origin: TEST_WEB_ORIGIN,
					"Access-Control-Request-Method": "POST",
					"Access-Control-Request-Headers": "content-type",
				},
			},
			env,
		);

		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(
			TEST_WEB_ORIGIN,
		);
		expect(preflight.headers.get("Access-Control-Allow-Credentials")).toBe(
			"true",
		);
		expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain(
			"POST",
		);
		expect(preflight.headers.get("Access-Control-Max-Age")).toBe("600");
	});

	it("does not allow an unknown origin", async () => {
		const app = createTestApp();
		const preflight = await app.request(
			"/auth/exchange",
			{
				method: "OPTIONS",
				headers: {
					Origin: "https://evil.example",
					"Access-Control-Request-Method": "POST",
				},
			},
			env,
		);

		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
	});

	it("exposes the retry hint to the allowed origin", async () => {
		const app = createTestApp();
		const response = await app.request(
			"/auth/session",
			{ headers: { Origin: TEST_WEB_ORIGIN } },
			env,
		);

		expect(response.status).toBe(401);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
			TEST_WEB_ORIGIN,
		);
		expect(response.headers.get("Access-Control-Expose-Headers")).toContain(
			"Retry-After",
		);
		expect(response.headers.get("Vary")).toContain("Origin");
	});
});

describe("cookie mutation origin guard", () => {
	it("protects cookie-authenticated mutations by default", async () => {
		const app = createTestApp();
		app.post("/test/mutate", (c) => c.json({ ok: true }));

		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(exchange);

		const blocked = await app.request(
			"/test/mutate",
			{
				method: "POST",
				headers: { Cookie: `__Host-fairshare_session=${cookie}` },
			},
			env,
		);
		expect(blocked.status).toBe(403);
		expect((await readError(blocked)).error.code).toBe("origin_not_allowed");

		const allowed = await app.request(
			"/test/mutate",
			{
				method: "POST",
				headers: {
					Cookie: `__Host-fairshare_session=${cookie}`,
					Origin: TEST_WEB_ORIGIN,
				},
			},
			env,
		);
		expect(allowed.status).toBe(200);
	});

	it("requires an origin for bearer exchange while a session cookie is present", async () => {
		const app = createTestApp();
		const cookieExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const cookie = requireSessionIdCookie(cookieExchange);

		const blocked = await app.request(
			"/auth/exchange",
			{
				...exchangeRequest(await signSupabaseToken()).init,
				headers: {
					"Content-Type": "application/json",
					"CF-Connecting-IP": TEST_CLIENT_IP,
					Cookie: `__Host-fairshare_session=${cookie}`,
				},
			},
			env,
		);
		expect(blocked.status).toBe(403);
		expect((await readError(blocked)).error.code).toBe("origin_not_allowed");

		const allowed = await app.request(
			"/auth/exchange",
			{
				...exchangeRequest(
					await signSupabaseToken({
						isAnonymous: false,
						email: "bearer@example.com",
						emailVerified: true,
					}),
				).init,
				headers: {
					"Content-Type": "application/json",
					"CF-Connecting-IP": TEST_CLIENT_IP,
					Cookie: `__Host-fairshare_session=${cookie}`,
					Origin: TEST_WEB_ORIGIN,
				},
			},
			env,
		);
		expect(allowed.status).toBe(200);
		const body = await readExchange(allowed);
		expect(body.token).toBeDefined();
		// The ambient cookie session must not participate in a bearer exchange.
		expect(body.merge).toBeNull();
		expect(
			(await app.request("/auth/session", sessionRequest(cookie, true), env))
				.status,
		).toBe(200);
	});

	it("does not merge a cookie guest from an unallowlisted origin", async () => {
		const app = createTestApp();
		const victim = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), {
				transport: "cookie",
			}).init,
			env,
		);
		const victimCookie = requireSessionIdCookie(victim);

		const attack = await app.request(
			"/auth/exchange",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"CF-Connecting-IP": TEST_CLIENT_IP,
					Cookie: `__Host-fairshare_session=${victimCookie}`,
					Origin: "http://localhost:9999",
				},
				body: JSON.stringify({
					accessToken: await signSupabaseToken({
						isAnonymous: false,
						email: "attacker@example.com",
						emailVerified: true,
					}),
					transport: "bearer",
				}),
			},
			env,
		);

		expect(attack.status).toBe(403);
		expect((await readError(attack)).error.code).toBe("origin_not_allowed");
		expect(
			(
				await app.request(
					"/auth/session",
					sessionRequest(victimCookie, true),
					env,
				)
			).status,
		).toBe(200);
	});

	it("lets bearer-authenticated mutations proceed without an origin", async () => {
		const app = createTestApp();
		app.post("/test/mutate", (c) => c.json({ ok: true }));

		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken()).init,
			env,
		);
		const token = requireToken(await readExchange(exchange));

		const response = await app.request(
			"/test/mutate",
			{
				method: "POST",
				headers: { Authorization: `Bearer ${token}` },
			},
			env,
		);
		expect(response.status).toBe(200);
	});
});
