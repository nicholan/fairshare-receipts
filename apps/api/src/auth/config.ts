import { ApiError } from "../http/errors";
import type { AppBindings } from "../types";
import {
	createSupabaseTokenVerifier,
	getRemoteKeyResolver,
	type SupabaseTokenVerifier,
	supabaseIssuerFromUrl,
	supabaseJwksUrlFromEnv,
} from "./jwt";

const verifierCache = new Map<string, SupabaseTokenVerifier>();

/**
 * Builds (and caches) the production verifier from Worker configuration. Only
 * the project URL and JWKS URL are needed; no Supabase secret is used here.
 */
export function getSupabaseVerifier(env: AppBindings): SupabaseTokenVerifier {
	try {
		if (env.SUPABASE_URL === undefined || env.SUPABASE_URL === "") {
			throw new Error("SUPABASE_URL is not configured");
		}
		const issuer = supabaseIssuerFromUrl(env.SUPABASE_URL);
		const jwksUrl = supabaseJwksUrlFromEnv(env);
		const cacheKey = `${issuer}|${jwksUrl}`;

		const cached = verifierCache.get(cacheKey);
		if (cached !== undefined) {
			return cached;
		}

		const verifier = createSupabaseTokenVerifier({
			issuer,
			getKey: getRemoteKeyResolver(jwksUrl),
		});
		verifierCache.set(cacheKey, verifier);
		return verifier;
	} catch (error) {
		throw new ApiError(
			500,
			"internal_error",
			"Authentication is not configured",
			{
				cause: error,
			},
		);
	}
}
