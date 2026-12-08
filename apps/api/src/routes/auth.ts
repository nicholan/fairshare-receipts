import {
	consumeGuestDeviceToken,
	createGuestDeviceToken,
	getPrincipal,
	listActiveSessionsForPrincipal,
	revokeOtherSessions,
	revokeOwnedSession,
	revokeSession,
} from "@fairshare/db";
import {
	type AuthExchangeResponse,
	type AuthSessionListResponse,
	type AuthSessionResponse,
	type AuthSessionRevokeOthersResponse,
	authExchangeInputSchema,
	authSessionRevokeInputSchema,
	type GuestDeviceTokenCreateResponse,
	guestDeviceLinkInputSchema,
} from "@fairshare/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
	clearSessionCookie,
	readSessionCookie,
	writeSessionCookie,
} from "../auth/cookie";
import { type ExchangeResult, exchangeSupabaseToken } from "../auth/exchange";
import type { SupabaseTokenVerifier } from "../auth/jwt";
import { requireAuthContext } from "../auth/middleware";
import { assertAllowedOrigin } from "../auth/origin";
import {
	issueSession,
	resolveSession,
	type SessionPolicy,
} from "../auth/session";
import { generateSessionToken, hashSessionToken } from "../auth/tokens";
import { ApiError } from "../http/errors";
import {
	checkRateLimit,
	clientIdentifier,
	type RateLimitConfig,
} from "../http/rate-limit";
import { parseJsonBody } from "../http/validation";
import type { AppContext, AppEnv } from "../types";

/** An access token is small; this also bounds unauthenticated JSON parsing. */
const AUTH_EXCHANGE_MAX_BODY_BYTES = 16 * 1024;

/** Guest device tokens are one-time and short-lived. */
const GUEST_DEVICE_TOKEN_TTL_MS = 10 * 60 * 1000;
const GUEST_DEVICE_TOKEN_CREATE_LIMIT = {
	limit: 10,
	windowMs: 60 * 60 * 1000,
} as const;
const SESSION_REVOKE_MAX_BODY_BYTES = 4 * 1024;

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

	router.post(
		"/exchange",
		bodyLimit({
			maxSize: AUTH_EXCHANGE_MAX_BODY_BYTES,
			onError: () => {
				throw new ApiError(
					413,
					"payload_too_large",
					"Request body is too large",
				);
			},
		}),
		async (c) => {
			const now = deps.now();

			// Rate-limit before parsing so unauthenticated requests cannot spend
			// parser CPU ahead of the abuse control.
			const decision = await checkRateLimit(c.get("db"), {
				scope: "auth.exchange",
				identifier: clientIdentifier(c.req.raw),
				config: deps.exchangeRateLimit,
				now,
				pepper: c.env.RATE_LIMIT_PEPPER,
			});
			if (!decision.allowed) {
				throw new ApiError(
					429,
					"rate_limited",
					"Too many authentication attempts; try again later",
					{ retryAfterSeconds: decision.retryAfterSeconds },
				);
			}

			const body = await parseJsonBody(c, authExchangeInputSchema);

			// Cookie transport is ambient-credential auth, and a session cookie
			// can resolve even when the body declares bearer transport. Require a
			// same-origin browser request in both cases, before token verification.
			if (body.transport === "cookie" || readSessionCookie(c) !== null) {
				assertAllowedOrigin(c, deps.getAllowedOrigins(c));
			}

			const auth = c.get("auth");
			// Never use an ambient cookie session for a bearer exchange. The
			// browser client must choose cookie transport if it wants the cookie
			// session to participate; this keeps a CSRF miss from merging a guest.
			const currentSession =
				auth === null ||
				(body.transport === "bearer" && auth.source === "cookie")
					? null
					: { principal: auth.principal, session: auth.session };

			const result = await exchangeSupabaseToken(c.get("db"), {
				accessToken: body.accessToken,
				verifier: deps.getVerifier(c),
				currentSession,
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
		},
	);

	router.post("/guest-device-token", async (c) => {
		const auth = requireAuthContext(c);
		if (auth.principal.kind !== "guest") {
			throw new ApiError(
				403,
				"forbidden",
				"Only guest accounts can create device-link tokens",
			);
		}
		const now = deps.now();
		const decision = await checkRateLimit(c.get("db"), {
			scope: "auth.guestDeviceToken",
			identifier: auth.principal.id,
			config: GUEST_DEVICE_TOKEN_CREATE_LIMIT,
			now,
			pepper: c.env.RATE_LIMIT_PEPPER,
		});
		if (!decision.allowed) {
			throw new ApiError(
				429,
				"rate_limited",
				"Too many device-link codes; try again later",
				{ retryAfterSeconds: decision.retryAfterSeconds },
			);
		}
		const token = generateSessionToken();
		const expiresAt = new Date(now.getTime() + GUEST_DEVICE_TOKEN_TTL_MS);
		await createGuestDeviceToken(c.get("db"), {
			id: crypto.randomUUID(),
			principalId: auth.principal.id,
			tokenHash: await hashSessionToken(token),
			now,
			expiresAt,
		});
		return c.json(
			{
				token,
				expiresAt: expiresAt.toISOString(),
			} satisfies GuestDeviceTokenCreateResponse,
			200,
		);
	});

	router.post(
		"/guest-device-link",
		bodyLimit({
			maxSize: AUTH_EXCHANGE_MAX_BODY_BYTES,
			onError: () => {
				throw new ApiError(
					413,
					"payload_too_large",
					"Request body is too large",
				);
			},
		}),
		async (c) => {
			const now = deps.now();
			const decision = await checkRateLimit(c.get("db"), {
				scope: "auth.guestDeviceLink",
				identifier: clientIdentifier(c.req.raw),
				config: deps.exchangeRateLimit,
				now,
				pepper: c.env.RATE_LIMIT_PEPPER,
			});
			if (!decision.allowed) {
				throw new ApiError(
					429,
					"rate_limited",
					"Too many device-link attempts; try again later",
					{ retryAfterSeconds: decision.retryAfterSeconds },
				);
			}

			const body = await parseJsonBody(c, guestDeviceLinkInputSchema);
			if (body.transport === "cookie" || readSessionCookie(c) !== null) {
				assertAllowedOrigin(c, deps.getAllowedOrigins(c));
			}

			const principalId = await consumeGuestDeviceToken(c.get("db"), {
				tokenHash: await hashSessionToken(body.token),
				now,
			});
			if (principalId === null) {
				throw new ApiError(
					401,
					"unauthorized",
					"That device link is not valid or has expired",
				);
			}
			const principal = await getPrincipal(c.get("db"), principalId);
			if (principal === null || principal.kind !== "guest") {
				throw new ApiError(
					401,
					"unauthorized",
					"That device link is not valid or has expired",
				);
			}

			const issued = await issueSession(c.get("db"), {
				principalId: principal.id,
				supabaseSessionId: null,
				now,
				policy: deps.policy,
			});
			const response = {
				principal: { id: principal.id, kind: principal.kind },
				session: {
					expiresAt: issued.session.expiresAt.toISOString(),
					absoluteExpiresAt: issued.session.absoluteExpiresAt.toISOString(),
				},
				merge: null,
			} satisfies AuthExchangeResponse;

			if (body.transport === "cookie") {
				const maxAgeSeconds = Math.max(
					1,
					Math.floor(
						(issued.session.absoluteExpiresAt.getTime() - now.getTime()) / 1000,
					),
				);
				writeSessionCookie(c, issued.token, maxAgeSeconds);
				return c.json(response, 200);
			}

			return c.json({ ...response, token: issued.token }, 200);
		},
	);

	router.get("/sessions", async (c) => {
		const auth = requireAuthContext(c);
		const now = deps.now();
		const active = await listActiveSessionsForPrincipal(c.get("db"), {
			principalId: auth.principal.id,
			now,
		});
		return c.json(
			{
				sessions: active.map((session) => ({
					id: session.id,
					createdAt: session.createdAt.toISOString(),
					lastSeenAt: session.lastSeenAt.toISOString(),
					expiresAt: session.expiresAt.toISOString(),
					absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
					current: session.id === auth.session.id,
				})),
			} satisfies AuthSessionListResponse,
			200,
		);
	});

	router.post(
		"/sessions/revoke",
		bodyLimit({
			maxSize: SESSION_REVOKE_MAX_BODY_BYTES,
			onError: () => {
				throw new ApiError(
					413,
					"payload_too_large",
					"Request body is too large",
				);
			},
		}),
		async (c) => {
			const auth = requireAuthContext(c);
			const body = await parseJsonBody(c, authSessionRevokeInputSchema);
			if (body.sessionId === auth.session.id) {
				throw new ApiError(
					400,
					"bad_request",
					"Use sign out to end this session",
				);
			}
			const revoked = await revokeOwnedSession(c.get("db"), {
				principalId: auth.principal.id,
				sessionId: body.sessionId,
				revokedAt: deps.now(),
			});
			if (!revoked) {
				throw new ApiError(404, "not_found", "Session not found");
			}
			return c.body(null, 204);
		},
	);

	router.post("/sessions/revoke-others", async (c) => {
		const auth = requireAuthContext(c);
		const revokedIds = await revokeOtherSessions(c.get("db"), {
			principalId: auth.principal.id,
			currentSessionId: auth.session.id,
			revokedAt: deps.now(),
		});
		return c.json(
			{
				revokedCount: revokedIds.length,
			} satisfies AuthSessionRevokeOthersResponse,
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
		const cookieToken = readSessionCookie(c);

		// Cookie-origin protection is applied globally in `createApp`; this
		// handler revokes every credential the request actually carries, so a
		// mixed cookie + bearer request cannot leave one session alive.
		const sessionIds = new Set<string>();
		if (auth !== null) {
			sessionIds.add(auth.session.id);
		}
		if (cookieToken !== null) {
			const cookieSession = await resolveSession(c.get("db"), {
				token: cookieToken,
				now,
				policy: deps.policy,
			});
			if (cookieSession !== null) {
				sessionIds.add(cookieSession.session.id);
			}
		}

		await Promise.all(
			[...sessionIds].map((sessionId) =>
				revokeSession(c.get("db"), { sessionId, revokedAt: now }),
			),
		);

		// Clear even when the cookie was already invalid so browsers do not keep
		// sending a dead token.
		if (cookieToken !== null) {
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
