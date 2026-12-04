import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
	AUTH_EXCHANGE_MAX_BODY_BYTES,
	exchangeSupabaseToken,
	fetchWithLocalSession,
} from "./api";
import { getAuthConfig } from "./config";

const API_URL = "https://api.example.com";
const SESSION = {
	expiresAt: "2026-12-04T12:00:00.000Z",
	absoluteExpiresAt: "2027-03-04T12:00:00.000Z",
};
const EXCHANGE_RESPONSE = {
	principal: { id: "principal_1", kind: "guest" },
	session: SESSION,
	token: "local-token",
	merge: null,
};

const originalFetch = globalThis.fetch;

interface CapturedRequest {
	readonly url: string;
	readonly init: RequestInit;
}

let requests: CapturedRequest[] = [];
let responder: (request: CapturedRequest) => Response | Promise<Response>;

beforeEach(() => {
	process.env.EXPO_PUBLIC_API_URL = API_URL;
	process.env.EXPO_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
	process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
	// Ensure a test file that ran earlier cannot leave a stale config cache.
	getAuthConfig();
	requests = [];
	responder = () => json(EXCHANGE_RESPONSE);
	globalThis.fetch = (async (input, init) => {
		const request = {
			url: typeof input === "string" ? input : input.toString(),
			init: init ?? {},
		};
		requests.push(request);
		return await responder(request);
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("exchangeSupabaseToken", () => {
	test("sends the token and guest local token only to /auth/exchange", async () => {
		const response = await exchangeSupabaseToken({
			accessToken: "supabase-access-token",
			transport: "bearer",
			localToken: "guest-local-token",
		});

		expect(response.principal.id).toBe("principal_1");
		expect(requests).toHaveLength(1);
		const [request] = requests;
		expect(request?.url).toBe(`${API_URL}/auth/exchange`);
		expect(request?.init.method).toBe("POST");
		expect(request?.init.credentials).toBe("omit");
		expect(new Headers(request?.init.headers).get("Authorization")).toBe(
			"Bearer guest-local-token",
		);
		const body = JSON.parse(String(request?.init.body)) as {
			accessToken: string;
			transport: string;
		};
		expect(body).toEqual({
			accessToken: "supabase-access-token",
			transport: "bearer",
		});
	});

	test("sends a cookie exchange with credentials and no bearer token", async () => {
		responder = () => json({ ...EXCHANGE_RESPONSE, token: undefined });
		await exchangeSupabaseToken({
			accessToken: "supabase-access-token",
			transport: "cookie",
			localToken: null,
		});

		const [request] = requests;
		expect(request?.init.credentials).toBe("include");
		expect(new Headers(request?.init.headers).get("Authorization")).toBeNull();
	});

	test("rejects an oversized exchange body before fetch", async () => {
		const token = "x".repeat(AUTH_EXCHANGE_MAX_BODY_BYTES);
		await expect(
			exchangeSupabaseToken({
				accessToken: token,
				transport: "bearer",
				localToken: null,
			}),
		).rejects.toThrow();
		expect(requests).toHaveLength(0);
	});
});

describe("fetchWithLocalSession", () => {
	test("strips caller Authorization/Cookie and retries one 401", async () => {
		let attempts = 0;
		responder = () => {
			attempts += 1;
			return attempts === 1
				? json({ error: { code: "unauthorized", message: "expired" } }, 401)
				: new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		const response = await fetchWithLocalSession({
			path: "/trips",
			init: {
				headers: {
					Authorization: "Bearer supabase-jwt",
					Cookie: "should-not-be-sent=1",
				},
			},
			transport: "bearer",
			getLocalToken: async () => "old-local-token",
			refreshLocalSession: async () => "new-local-token",
		});

		expect(response.status).toBe(200);
		expect(requests).toHaveLength(2);
		for (const request of requests) {
			const headers = new Headers(request.init.headers);
			expect(headers.get("Authorization")).not.toBe("Bearer supabase-jwt");
			expect(headers.get("Cookie")).toBeNull();
		}
		expect(new Headers(requests[0]?.init.headers).get("Authorization")).toBe(
			"Bearer old-local-token",
		);
		expect(new Headers(requests[1]?.init.headers).get("Authorization")).toBe(
			"Bearer new-local-token",
		);
	});

	test("does not allow absolute URLs", async () => {
		await expect(
			fetchWithLocalSession({
				path: "https://evil.example/trips",
				transport: "bearer",
				getLocalToken: async () => "old-local-token",
				refreshLocalSession: async () => "new-local-token",
			}),
		).rejects.toThrow();
		expect(requests).toHaveLength(0);
	});
});

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}
