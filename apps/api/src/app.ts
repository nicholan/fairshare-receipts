import { Hono } from "hono";
import { cors } from "hono/cors";

import { getSupabaseVerifier } from "./auth/config";
import type { SupabaseTokenVerifier } from "./auth/jwt";
import {
	createCookieOriginGuard,
	createResolveAuth,
	dbMiddleware,
} from "./auth/middleware";
import { parseAllowedOrigins } from "./auth/origin";
import { DEFAULT_SESSION_POLICY, type SessionPolicy } from "./auth/session";
import { ApiError, apiErrorBody } from "./http/errors";
import {
	DEFAULT_EXCHANGE_RATE_LIMIT,
	type RateLimitConfig,
} from "./http/rate-limit";
import { createAuthRoutes } from "./routes/auth";
import type { AppBindings, AppContext, AppEnv } from "./types";

export interface AppOptions {
	/** Injected by tests; production builds a JWKS verifier from Worker config. */
	readonly verifySupabaseToken?: SupabaseTokenVerifier;
	/** Overrides `WEB_ORIGIN`; an empty list rejects every cookie request. */
	readonly allowedOrigins?: readonly string[];
	readonly now?: () => Date;
	readonly sessionPolicy?: Partial<SessionPolicy>;
	readonly exchangeRateLimit?: RateLimitConfig;
}

export function createApp(options: AppOptions = {}): Hono<AppEnv> {
	const app = new Hono<AppEnv>();
	const now = options.now ?? (() => new Date());
	const policy: SessionPolicy = {
		...DEFAULT_SESSION_POLICY,
		...options.sessionPolicy,
	};
	const allowedOriginsFor = (c: AppContext): readonly string[] =>
		options.allowedOrigins ?? parseAllowedOrigins(c.env.WEB_ORIGIN);

	// Credentialed CORS for the same-site web client. CORS does not authorize
	// requests; it only lets the allowlisted browser origin read the response.
	app.use(
		"*",
		cors({
			origin: (origin, c) => {
				// Hono types the callback context without our bindings; this cast
				// is confined to reading one optional string binding.
				const bindings = c.env as AppBindings;
				const allowed =
					options.allowedOrigins ?? parseAllowedOrigins(bindings.WEB_ORIGIN);
				return allowed.includes(origin) ? origin : null;
			},
			allowMethods: ["GET", "POST", "OPTIONS"],
			allowHeaders: ["Content-Type", "Authorization"],
			exposeHeaders: ["Retry-After"],
			credentials: true,
			maxAge: 600,
		}),
	);

	app.use("*", dbMiddleware);
	app.use("*", createResolveAuth({ now, policy }));
	app.use(
		"*",
		createCookieOriginGuard({ getAllowedOrigins: allowedOriginsFor }),
	);

	app.route(
		"/auth",
		createAuthRoutes({
			now,
			policy,
			getVerifier: (c: AppContext) =>
				options.verifySupabaseToken ?? getSupabaseVerifier(c.env),
			getAllowedOrigins: allowedOriginsFor,
			exchangeRateLimit:
				options.exchangeRateLimit ?? DEFAULT_EXCHANGE_RATE_LIMIT,
		}),
	);

	app.get("/", (c) => c.text("Hello Hono!"));

	app.notFound((c) =>
		c.json(
			{
				error: { code: "not_found" as const, message: "Route not found" },
			},
			404,
		),
	);

	app.onError((error, c) => {
		if (error instanceof ApiError) {
			if (error.retryAfterSeconds !== undefined) {
				c.header("Retry-After", String(error.retryAfterSeconds));
			}
			return c.json(apiErrorBody(error), error.status);
		}

		// Never echo internal messages: they may contain database values or PII.
		console.error(
			"Unhandled API error",
			error instanceof Error ? error.name : "unknown",
		);
		return c.json(
			{
				error: {
					code: "internal_error" as const,
					message: "Internal server error",
				},
			},
			500,
		);
	});

	return app;
}
