import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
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
import type { OcrProvider } from "./extract/ocr/provider";
import { ApiError, apiErrorBody } from "./http/errors";
import {
	DEFAULT_EXCHANGE_RATE_LIMIT,
	DEFAULT_SCAN_UPLOAD_RATE_LIMIT,
	type RateLimitConfig,
} from "./http/rate-limit";
import { createAuthRoutes } from "./routes/auth";
import { createReceiptScanRoutes } from "./routes/receipt-scans";
import { createTrpcHandler } from "./trpc/mount";
import type { AppBindings, AppContext, AppEnv } from "./types";

/** Domain procedure bodies are small; this bounds tRPC request parsing. */
const TRPC_MAX_BODY_BYTES = 64 * 1024;

export interface AppOptions {
	/** Injected by tests; production builds a JWKS verifier from Worker config. */
	readonly verifySupabaseToken?: SupabaseTokenVerifier;
	/** Overrides `WEB_ORIGIN`; an empty list rejects every cookie request. */
	readonly allowedOrigins?: readonly string[];
	readonly now?: () => Date;
	readonly sessionPolicy?: Partial<SessionPolicy>;
	readonly exchangeRateLimit?: RateLimitConfig;
	readonly scanUploadRateLimit?: RateLimitConfig;
	readonly scanProcessRateLimit?: RateLimitConfig;
	/** Tests inject a fake provider; production builds Google Vision from env. */
	readonly ocrProvider?: OcrProvider;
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

	app.route(
		"/trips",
		createReceiptScanRoutes({
			now,
			uploadRateLimit:
				options.scanUploadRateLimit ?? DEFAULT_SCAN_UPLOAD_RATE_LIMIT,
		}),
	);

	// tRPC is mounted after the global database, auth, and cookie-origin
	// middleware so domain procedures never re-resolve a session. Domain
	// requests use the local session only (ADR-0008).
	const handleTrpcRequest = createTrpcHandler({
		now,
		ocrProvider: options.ocrProvider,
		scanProcessRateLimit: options.scanProcessRateLimit,
	});
	app.use(
		"/trpc/*",
		bodyLimit({
			maxSize: TRPC_MAX_BODY_BYTES,
			onError: () => {
				throw new ApiError(
					413,
					"payload_too_large",
					"Request body is too large",
				);
			},
		}),
	);
	app.all("/trpc/*", (c) => handleTrpcRequest(c));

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
