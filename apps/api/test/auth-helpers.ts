import { env } from "cloudflare:test";
import {
	type ApiErrorBody,
	type AuthExchangeResponse,
	apiErrorSchema,
	authExchangeResponseSchema,
} from "@fairshare/shared";
import type { Hono } from "hono";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import * as v from "valibot";
import { type AppOptions, createApp } from "../src/app";
import { createSupabaseTokenVerifier } from "../src/auth/jwt";
import type { AppEnv } from "../src/types";

export const TEST_SUPABASE_URL = "https://test-project.supabase.co";
export const TEST_ISSUER = `${TEST_SUPABASE_URL}/auth/v1`;
export const TEST_AUDIENCE = "authenticated";
export const TEST_WEB_ORIGIN = "http://localhost:8081";
export const TEST_CLIENT_IP = "203.0.113.10";
const KEY_ID = "test-signing-key";

const { privateKey, publicKey } = await generateKeyPair("ES256", {
	extractable: true,
});
const publicJwk = await exportJWK(publicKey);
const keyResolver = createLocalJWKSet({
	keys: [{ ...publicJwk, kid: KEY_ID, alg: "ES256", use: "sig" }],
});

export const testVerifier = createSupabaseTokenVerifier({
	getKey: keyResolver,
	issuer: TEST_ISSUER,
});

export interface TestClaims {
	readonly sub?: string;
	readonly sessionId?: string;
	readonly isAnonymous?: boolean;
	readonly email?: string;
	readonly emailVerified?: boolean;
	readonly issuer?: string;
	readonly audience?: string;
	readonly expiresInSeconds?: number;
	readonly role?: string;
	readonly omitSessionId?: boolean;
	readonly omitSubject?: boolean;
	readonly omitIsAnonymous?: boolean;
	readonly omitRole?: boolean;
}

export async function signSupabaseToken(
	claims: TestClaims = {},
): Promise<string> {
	const nowSeconds = Math.floor(Date.now() / 1000);
	const payload: Record<string, unknown> = {};
	if (claims.omitIsAnonymous !== true) {
		payload.is_anonymous = claims.isAnonymous ?? true;
	}
	if (claims.omitRole !== true) {
		payload.role = claims.role ?? "authenticated";
	}
	if (claims.omitSubject !== true) {
		payload.sub = claims.sub ?? crypto.randomUUID();
	}
	if (claims.omitSessionId !== true) {
		payload.session_id = claims.sessionId ?? crypto.randomUUID();
	}
	if (claims.email !== undefined) {
		payload.email = claims.email;
	}
	if (claims.emailVerified !== undefined) {
		payload.email_verified = claims.emailVerified;
	}

	return new SignJWT(payload)
		.setProtectedHeader({ alg: "ES256", kid: KEY_ID })
		.setIssuer(claims.issuer ?? TEST_ISSUER)
		.setAudience(claims.audience ?? TEST_AUDIENCE)
		.setIssuedAt(nowSeconds)
		.setExpirationTime(nowSeconds + (claims.expiresInSeconds ?? 3600))
		.sign(privateKey);
}

export function createTestApp(
	options: Omit<AppOptions, "verifySupabaseToken" | "allowedOrigins"> & {
		readonly allowedOrigins?: readonly string[];
	} = {},
): Hono<AppEnv> {
	return createApp({
		exchangeRateLimit: { limit: 1_000, windowMs: 60_000 },
		scanUploadRateLimit: { limit: 1_000, windowMs: 60_000 },
		scanProcessRateLimit: { limit: 1_000, windowMs: 60_000 },
		...options,
		verifySupabaseToken: testVerifier,
		allowedOrigins: options.allowedOrigins ?? [TEST_WEB_ORIGIN],
	});
}

export interface ExchangeRequestOptions {
	readonly transport?: "cookie" | "bearer";
	readonly origin?: string | null;
	readonly ip?: string;
	readonly sessionToken?: string;
}

export function exchangeRequest(
	accessToken: string,
	options: ExchangeRequestOptions = {},
): {
	readonly url: string;
	readonly init: RequestInit;
} {
	const transport = options.transport ?? "bearer";
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"CF-Connecting-IP": options.ip ?? TEST_CLIENT_IP,
	};
	if (transport === "cookie") {
		const origin =
			options.origin === undefined ? TEST_WEB_ORIGIN : options.origin;
		if (origin !== null) {
			headers.Origin = origin;
		}
	}
	if (options.sessionToken !== undefined) {
		headers.Authorization = `Bearer ${options.sessionToken}`;
	}

	return {
		url: "/auth/exchange",
		init: {
			method: "POST",
			headers,
			body: JSON.stringify({ accessToken, transport }),
		},
	};
}

export async function requestWithApp(
	app: Hono<AppEnv>,
	path: string,
	init?: RequestInit,
): Promise<Response> {
	return app.request(path, init, env);
}

export function jsonRequest(
	body: unknown,
	options: { readonly origin?: string; readonly ip?: string } = {},
): RequestInit {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"CF-Connecting-IP": options.ip ?? TEST_CLIENT_IP,
	};
	if (options.origin !== undefined) {
		headers.Origin = options.origin;
	}
	return { method: "POST", headers, body: JSON.stringify(body) };
}

export async function readExchange(
	response: Response,
): Promise<AuthExchangeResponse> {
	const parsed = v.safeParse(authExchangeResponseSchema, await response.json());
	if (!parsed.success) {
		throw new Error("Response did not match authExchangeResponseSchema");
	}
	return parsed.output;
}

export async function readError(response: Response): Promise<ApiErrorBody> {
	const parsed = v.safeParse(apiErrorSchema, await response.json());
	if (!parsed.success) {
		throw new Error("Response did not match apiErrorSchema");
	}
	return parsed.output;
}

export function requireToken(body: AuthExchangeResponse): string {
	if (body.token === undefined) {
		throw new Error("Expected a bearer token in the exchange response");
	}
	return body.token;
}

export function requireSessionIdCookie(response: Response): string {
	const header = response.headers.get("Set-Cookie") ?? "";
	const match = /__Host-fairshare_session=([^;]+)/.exec(header);
	if (match?.[1] === undefined) {
		throw new Error("Expected a session cookie");
	}
	return match[1];
}

export function sessionRequest(token: string, cookie = false): RequestInit {
	return cookie
		? { headers: { Cookie: `__Host-fairshare_session=${token}` } }
		: { headers: { Authorization: `Bearer ${token}` } };
}
