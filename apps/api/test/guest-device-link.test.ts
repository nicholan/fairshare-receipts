import { env } from "cloudflare:test";
import {
	authExchangeResponseSchema,
	guestDeviceTokenCreateResponseSchema,
} from "@fairshare/shared";
import * as v from "valibot";
import { describe, expect, test } from "vitest";

import {
	createTestApp,
	requireSessionIdCookie,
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
