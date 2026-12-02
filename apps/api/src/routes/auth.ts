import { revokeSession } from "@fairshare/db";
import {
	type AuthExchangeResponse,
	type AuthSessionResponse,
	authExchangeInputSchema,
} from "@fairshare/shared";
import { Hono } from "hono";
import {
	clearSessionCookie,
	readSessionCookie,
	writeSessionCookie,
} from "../auth/cookie";
import { type ExchangeResult, exchangeSupabaseToken } from "../auth/exchange";
import type { SupabaseTokenVerifier } from "../auth/jwt";
import { requireAuthContext } from "../auth/middleware";
import { assertAllowedOrigin } from "../auth/origin";
import type { SessionPolicy } from "../auth/session";
import { ApiError } from "../http/errors";
import {
	checkRateLimit,
	clientIdentifier,
	type RateLimitConfig,
} from "../http/rate-limit";
import { parseJsonBody } from "../http/validation";
import type { AppContext, AppEnv } from "../types";

export interface AuthRouteDeps {
	readonly now: () => Date;
	readonly policy: SessionPolicy;
	readonly getVerifier: (c: AppContext) => SupabaseTokenVerifier;
	readonly getAllowedOrigins: (c: AppContext) => readonly string[];
	readonly exchangeRateLimit: RateLimitConfig;
}

export function createAuthRoutes(deps: AuthRouteDeps): Hono<AppEnv> {
	const router = new Hono<AppEnv>();

	router.use("*", async (c, next) => {
		c.header("Cache-Control", "no-store");
		await next();
	});

	router.post("/exchange", async (c) => {
		const body = await parseJsonBody(c, authExchangeInputSchema);
		const now = deps.now();

		// Cookie transport is ambient-credential auth: require a same-origin
		// browser request before any token verification.
		if (body.transport === "cookie") {
			assertAllowedOrigin(c, deps.getAllowedOrigins(c));
		}

		const decision = await checkRateLimit(c.get("db"), {
			scope: "auth.exchange",
			identifier: clientIdentifier(c.req.raw),
			config: deps.exchangeRateLimit,
			now,
		});
		if (!decision.allowed) {
			throw new ApiError(
				429,
				"rate_limited",
				"Too many authentication attempts; try again later",
				{ retryAfterSeconds: decision.retryAfterSeconds },
			);
		}

		const auth = c.get("auth");
		const result = await exchangeSupabaseToken(c.get("db"), {
			accessToken: body.accessToken,
			verifier: deps.getVerifier(c),
			currentSession:
				auth === null
					? null
					: { principal: auth.principal, session: auth.session },
			now,
			policy: deps.policy,
		});

		const response = buildExchangeResponse(result);
		if (body.transport === "cookie") {
			// Never let the cookie outlive the stored absolute session expiry.
			const maxAgeSeconds = Math.max(
				1,
				Math.floor(
					(result.session.absoluteExpiresAt.getTime() - now.getTime()) / 1000,
				),
			);
			writeSessionCookie(c, result.token, maxAgeSeconds);
			return c.json(response satisfies AuthExchangeResponse, 200);
		}

		return c.json(
			{ ...response, token: result.token } satisfies AuthExchangeResponse,
			200,
		);
	});

	router.get("/session", (c) => {
		const auth = requireAuthContext(c);
		return c.json(
			{
				principal: {
					id: auth.principal.id,
					kind: auth.principal.kind,
				},
				session: {
					expiresAt: auth.session.expiresAt.toISOString(),
					absoluteExpiresAt: auth.session.absoluteExpiresAt.toISOString(),
				},
			} satisfies AuthSessionResponse,
			200,
		);
	});

	router.post("/logout", async (c) => {
		const now = deps.now();
		const auth = c.get("auth");

		// Cookie-origin protection is applied globally in `createApp`; this
		// handler only revokes and clears.
		if (auth !== null) {
			await revokeSession(c.get("db"), {
				sessionId: auth.session.id,
				revokedAt: now,
			});
		}

		// Clear even when the cookie was already invalid so browsers do not keep
		// sending a dead token.
		if (auth?.source === "cookie" || readSessionCookie(c) !== null) {
			clearSessionCookie(c);
		}

		return c.body(null, 204);
	});

	return router;
}

function buildExchangeResponse(result: ExchangeResult): AuthExchangeResponse {
	return {
		principal: {
			id: result.principal.id,
			kind: result.principal.kind,
		},
		session: {
			expiresAt: result.session.expiresAt.toISOString(),
			absoluteExpiresAt: result.session.absoluteExpiresAt.toISOString(),
		},
		merge:
			result.merge === null
				? null
				: {
						movedMemberIds: [...result.merge.movedMemberIds],
						conflictMemberIds: [...result.merge.conflictMemberIds],
					},
	};
}
