import * as schema from "@fairshare/db";
import { drizzle } from "drizzle-orm/d1";
import { createMiddleware } from "hono/factory";

import { ApiError } from "../http/errors";
import type { AppContext, AppEnv, AuthContext } from "../types";
import { readSessionCookie } from "./cookie";
import { assertAllowedOrigin } from "./origin";
import { resolveSession, type SessionPolicy } from "./session";

export const dbMiddleware = createMiddleware<AppEnv>(async (c, next) => {
	c.set("db", drizzle(c.env.DB, { schema }));
	await next();
});

export interface AuthResolverOptions {
	readonly now: () => Date;
	readonly policy: SessionPolicy;
}

/**
 * Resolves the optional local session for every request. Domain routes call
 * `requireAuthContext`, so a missing or invalid session never becomes an
 * anonymous principal by inference.
 */
export function createResolveAuth(options: AuthResolverOptions) {
	return createMiddleware<AppEnv>(async (c, next) => {
		c.set("auth", await resolveRequestAuth(c, options));
		await next();
	});
}

export async function resolveRequestAuth(
	c: AppContext,
	options: AuthResolverOptions,
): Promise<AuthContext | null> {
	const bearerToken = readBearerToken(c.req.header("Authorization"));
	const cookieToken = readSessionCookie(c);
	const token = bearerToken ?? cookieToken;
	if (token === null) {
		return null;
	}

	const resolved = await resolveSession(c.get("db"), {
		token,
		now: options.now(),
		policy: options.policy,
	});
	if (resolved === null) {
		return null;
	}

	return {
		principal: resolved.principal,
		session: resolved.session,
		source: bearerToken === null ? "cookie" : "bearer",
	};
}

export function requireAuthContext(c: AppContext): AuthContext {
	const auth = c.get("auth");
	if (auth === null) {
		throw new ApiError(401, "unauthorized", "Authentication required");
	}
	return auth;
}

function readBearerToken(header: string | undefined): string | null {
	if (header === undefined) {
		return null;
	}
	const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(header.trim());
	return match?.[1] ?? null;
}

/**
 * Default CSRF / origin protection for state changes that carry the ambient
 * session cookie, whether or not it resolves to an active session. Applying it
 * globally means new mutating routes are protected unless they deliberately
 * opt out, instead of relying on each handler to remember. Bearer-only
 * requests carry no ambient credential and are not subject to it.
 */
export function createCookieOriginGuard(options: {
	readonly getAllowedOrigins: (c: AppContext) => readonly string[];
}) {
	return createMiddleware<AppEnv>(async (c, next) => {
		const method = c.req.method.toUpperCase();
		const isMutation =
			method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
		// Any request carrying the ambient cookie needs an Origin check,
		// including `/auth/exchange` when the body declares bearer transport or
		// when a stale bearer header made the cookie session unresolved. The
		// exchange handler also checks cookie transport before a cookie exists.
		const auth = c.get("auth");
		if (
			isMutation &&
			(auth?.source === "cookie" || readSessionCookie(c) !== null)
		) {
			assertAllowedOrigin(c, options.getAllowedOrigins(c));
		}
		await next();
	});
}
