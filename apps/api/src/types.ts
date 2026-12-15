import type { Database, Principal, Session } from "@fairshare/db";
import type { Context } from "hono";

export type { Database };

/**
 * Worker bindings used by the API. Supabase values are supplied by Wrangler
 * vars / secrets; they stay optional here so tests can inject a verifier and
 * environments fail closed only when an auth route is used.
 */
export interface AppBindings extends CloudflareBindings {
	readonly SUPABASE_URL?: string;
	readonly SUPABASE_JWKS_URL?: string;
	readonly WEB_ORIGIN?: string;
	/** Optional HMAC pepper for pseudonymous rate-limit identifiers. */
	readonly RATE_LIMIT_PEPPER?: string;
	/** Server-only Google Cloud Vision API key; never sent to the client. */
	readonly GOOGLE_VISION_API_KEY?: string;
}

export type AuthSource = "cookie" | "bearer";

export interface AuthContext {
	readonly principal: Principal;
	readonly session: Session;
	readonly source: AuthSource;
}

export interface AppVariables {
	db: Database;
	/** Null when the request carries no valid local session. */
	auth: AuthContext | null;
}

export interface AppEnv {
	Bindings: AppBindings;
	Variables: AppVariables;
}

export type AppContext = Context<AppEnv>;
