import { env } from "cloudflare:test";
import {
	authExchangeResponseSchema,
	authSessionListResponseSchema,
	guestDeviceTokenCreateResponseSchema,
} from "@fairshare/shared";
import * as v from "valibot";
import { describe, expect, test } from "vitest";

import {
	createTestApp,
	exchangeRequest,
	readExchange,
	requireSessionIdCookie,
	requireToken,
	signSupabaseToken,
	TEST_WEB_ORIGIN,
} from "./auth-helpers";
import { createSession } from "./trpc-helpers";

const DEVICE_LINK_TTL_MS = 10 * 60 * 1000;

function createToken(
	app: ReturnType<typeof createTestApp>,
	token: string,
): Promise<Response> {
	return Promise.resolve(
		app.request(
			"/auth/guest-device-token",
			{ method: "POST", headers: { Authorization: `Bearer ${token}` } },
			env,
		),
	);
}

function redeem(
	app: ReturnType<typeof createTestApp>,
	token: string,
	transport: "bearer" | "cookie" = "bearer",
): Promise<Response> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	if (transport === "cookie") {
		headers.Origin = TEST_WEB_ORIGIN;
	}
	return Promise.resolve(
		app.request(
			"/auth/guest-device-link",
			{
				method: "POST",
				headers,
				body: JSON.stringify({ token, transport }),
			},
			env,
		),
	);
}

describe("guest device links", () => {
	test("adds a concurrent local session for the same guest principal", async () => {
		const app = createTestApp();
		const guest = await createSession(app);

		const tokenResponse = await createToken(app, guest.token);
		expect(tokenResponse.status).toBe(200);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);

		const linkResponse = await redeem(app, deviceToken.token);
		expect(linkResponse.status).toBe(200);
		const linked = v.parse(
			authExchangeResponseSchema,
			await linkResponse.json(),
		);
		expect(linked.principal).toEqual({
			id: guest.principalId,
			kind: "guest",
		});
		expect(linked.token).toBeDefined();
		if (linked.token === undefined) {
			throw new Error("Expected a bearer session token");
		}

		// Both devices keep working: concurrent sessions, same principal.
		for (const token of [guest.token, linked.token]) {
			expect(
				(
					await app.request(
						"/auth/session",
						{ headers: { Authorization: `Bearer ${token}` } },
						env,
					)
				).status,
			).toBe(200);
		}
	});

	test("sets a web session cookie for cookie transport", async () => {
		const app = createTestApp();
		const guest = await createSession(app);
		const tokenResponse = await createToken(app, guest.token);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);

		const linkResponse = await redeem(app, deviceToken.token, "cookie");
		expect(linkResponse.status).toBe(200);
		expect(linkResponse.headers.get("set-cookie")).toContain(
			"__Host-fairshare_session=",
		);
		const cookie = requireSessionIdCookie(linkResponse);
		const sessionResponse = await app.request(
			"/auth/session",
			{ headers: { Cookie: `__Host-fairshare_session=${cookie}` } },
			env,
		);
		expect(sessionResponse.status).toBe(200);
		const body = await sessionResponse.json();
		expect(body).toMatchObject({
			principal: { id: guest.principalId, kind: "guest" },
		});
	});

	test("rejects reuse, invalid tokens, and account creators", async () => {
		const app = createTestApp();
		const guest = await createSession(app);
		const tokenResponse = await createToken(app, guest.token);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);

		expect((await redeem(app, deviceToken.token)).status).toBe(200);
		expect((await redeem(app, deviceToken.token)).status).toBe(401);
		expect((await redeem(app, "a".repeat(43))).status).toBe(401);

		const account = await createSession(app, {
			isAnonymous: false,
			email: `device-link-${crypto.randomUUID()}@example.com`,
			emailVerified: true,
		});
		expect((await createToken(app, account.token)).status).toBe(403);
	});

	test("expires an unused token", async () => {
		let now = new Date("2026-12-08T12:00:00.000Z");
		const app = createTestApp({ now: () => now });
		const guest = await createSession(app);
		const tokenResponse = await createToken(app, guest.token);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);

		now = new Date(now.getTime() + DEVICE_LINK_TTL_MS + 1000);
		expect((await redeem(app, deviceToken.token)).status).toBe(401);
	});
});

describe("session management", () => {
	test("lists and revokes a linked device session", async () => {
		const app = createTestApp();
		const guest = await createSession(app);
		const tokenResponse = await createToken(app, guest.token);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);
		const linkResponse = await redeem(app, deviceToken.token);
		const linked = v.parse(
			authExchangeResponseSchema,
			await linkResponse.json(),
		);
		if (linked.token === undefined) {
			throw new Error("Expected a bearer token");
		}

		const listResponse = await app.request(
			"/auth/sessions",
			{ headers: { Authorization: `Bearer ${guest.token}` } },
			env,
		);
		expect(listResponse.status).toBe(200);
		const sessions = v.parse(
			authSessionListResponseSchema,
			await listResponse.json(),
		).sessions;
		expect(sessions).toHaveLength(2);
		expect(sessions.filter((session) => session.current)).toHaveLength(1);
		const other = sessions.find((session) => !session.current);
		if (other === undefined) {
			throw new Error("Expected a linked session");
		}

		const revokeResponse = await app.request(
			"/auth/sessions/revoke",
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${guest.token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ sessionId: other.id }),
			},
			env,
		);
		expect(revokeResponse.status).toBe(204);
		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${linked.token}` } },
					env,
				)
			).status,
		).toBe(401);
		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${guest.token}` } },
					env,
				)
			).status,
		).toBe(200);
	});

	test("revokes all other sessions and rejects cross-principal revocation", async () => {
		const app = createTestApp();
		const guest = await createSession(app);
		const otherPrincipal = await createSession(app);
		const tokenResponse = await createToken(app, guest.token);
		const deviceToken = v.parse(
			guestDeviceTokenCreateResponseSchema,
			await tokenResponse.json(),
		);
		const linkResponse = await redeem(app, deviceToken.token);
		const linked = v.parse(
			authExchangeResponseSchema,
			await linkResponse.json(),
		);
		if (linked.token === undefined) {
			throw new Error("Expected a bearer token");
		}

		const listResponse = await app.request(
			"/auth/sessions",
			{ headers: { Authorization: `Bearer ${guest.token}` } },
			env,
		);
		const sessions = v.parse(
			authSessionListResponseSchema,
			await listResponse.json(),
		).sessions;
		const other = sessions.find((session) => !session.current);
		if (other === undefined) {
			throw new Error("Expected a linked session");
		}

		expect(
			(
				await app.request(
					"/auth/sessions/revoke",
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${otherPrincipal.token}`,
							"Content-Type": "application/json",
						},
						body: JSON.stringify({ sessionId: other.id }),
					},
					env,
				)
			).status,
		).toBe(404);
		expect(
			(
				await app.request(
					"/auth/sessions/revoke",
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${guest.token}`,
							"Content-Type": "application/json",
						},
						body: JSON.stringify({
							sessionId: sessions.find((s) => s.current)?.id,
						}),
					},
					env,
				)
			).status,
		).toBe(400);

		const revokeOthers = await app.request(
			"/auth/sessions/revoke-others",
			{ method: "POST", headers: { Authorization: `Bearer ${guest.token}` } },
			env,
		);
		expect(revokeOthers.status).toBe(200);
		expect(await revokeOthers.json()).toEqual({ revokedCount: 1 });
		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${linked.token}` } },
					env,
				)
			).status,
		).toBe(401);
		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${guest.token}` } },
					env,
				)
			).status,
		).toBe(200);
	});
});

describe("durable remote revocation", () => {
	test("a revoked Supabase-backed session cannot re-exchange itself", async () => {
		const app = createTestApp();
		const subject = crypto.randomUUID();
		const firstSupabaseSession = crypto.randomUUID();
		const secondSupabaseSession = crypto.randomUUID();

		const firstExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: subject,
					sessionId: firstSupabaseSession,
				}),
			).init,
			env,
		);
		const firstToken = requireToken(await readExchange(firstExchange));
		const secondExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: subject,
					sessionId: secondSupabaseSession,
				}),
			).init,
			env,
		);
		const secondToken = requireToken(await readExchange(secondExchange));

		const listResponse = await app.request(
			"/auth/sessions",
			{ headers: { Authorization: `Bearer ${firstToken}` } },
			env,
		);
		const sessions = v.parse(
			authSessionListResponseSchema,
			await listResponse.json(),
		).sessions;
		const other = sessions.find((session) => !session.current);
		if (other === undefined) {
			throw new Error("Expected a second session");
		}

		expect(
			(
				await app.request(
					"/auth/sessions/revoke",
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${firstToken}`,
							"Content-Type": "application/json",
						},
						body: JSON.stringify({ sessionId: other.id }),
					},
					env,
				)
			).status,
		).toBe(204);

		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${secondToken}` } },
					env,
				)
			).status,
		).toBe(401);

		// The normal client recovery path must not resurrect the revoked device.
		const resurrect = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: subject,
					sessionId: secondSupabaseSession,
				}),
			).init,
			env,
		);
		expect(resurrect.status).toBe(401);

		expect(
			(
				await app.request(
					"/auth/session",
					{ headers: { Authorization: `Bearer ${firstToken}` } },
					env,
				)
			).status,
		).toBe(200);
	});
});
