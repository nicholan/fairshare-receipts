import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import * as v from "valibot";

/** Supabase signs access tokens with an asymmetric key (ES256 in Phase 0). */
const SUPABASE_ALGORITHMS = ["ES256"] as const;
/** Supabase's audience for signed-in users. */
export const SUPABASE_AUDIENCE = "authenticated";
/** Tolerated clock skew between Supabase and the Worker. */
const CLOCK_TOLERANCE_SECONDS = 30;

/**
 * Claims the API relies on. Supabase access tokens carry more, but vendor
 * claims must not leak into shared domain code (ADR-0008).
 */
const supabaseAccessTokenClaimsSchema = v.object({
	sub: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
	session_id: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
	is_anonymous: v.optional(v.boolean()),
	email: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(320)))),
	email_verified: v.optional(v.boolean()),
	role: v.optional(v.string()),
});

export interface SupabaseIdentityClaims {
	/** Supabase user id; stable across anonymous-to-account upgrade. */
	readonly subject: string;
	/** Supabase auth session id; stable across token refresh (Phase 0). */
	readonly sessionId: string;
	/** Guests are anonymous Supabase users; accounts have a linked identity. */
	readonly isAnonymous: boolean;
	readonly email: string | null;
	readonly emailVerified: boolean;
}

export interface SupabaseVerifierConfig {
	readonly getKey: JWTVerifyGetKey;
	/** Project issuer, for example `https://<ref>.supabase.co/auth/v1`. */
	readonly issuer: string;
	readonly audience?: string;
}

export type SupabaseTokenVerifier = (
	accessToken: string,
) => Promise<SupabaseIdentityClaims>;

/** A verification failure that must map to an unauthenticated response. */
export class SupabaseTokenError extends Error {
	constructor(message: string, cause?: unknown) {
		super(message, cause === undefined ? undefined : { cause });
		this.name = "SupabaseTokenError";
	}
}

/**
 * Creates a verifier for Supabase access tokens. Signature, algorithm, issuer,
 * audience, and expiry are checked by `jose`; the claims the API depends on are
 * then validated as untrusted input before use.
 */
export function createSupabaseTokenVerifier(
	config: SupabaseVerifierConfig,
): SupabaseTokenVerifier {
	return async (accessToken) => {
		let payload: unknown;
		try {
			({ payload } = await jwtVerify(accessToken, config.getKey, {
				issuer: config.issuer,
				audience: config.audience ?? SUPABASE_AUDIENCE,
				algorithms: [...SUPABASE_ALGORITHMS],
				clockTolerance: CLOCK_TOLERANCE_SECONDS,
			}));
		} catch (error) {
			throw new SupabaseTokenError("Access token verification failed", error);
		}

		const parsed = v.safeParse(supabaseAccessTokenClaimsSchema, payload);
		if (!parsed.success) {
			throw new SupabaseTokenError("Access token claims are invalid");
		}
		const claims = parsed.output;

		// Reject service / anon keys if one is ever presented as a user token.
		if (claims.role !== undefined && claims.role !== "authenticated") {
			throw new SupabaseTokenError("Access token role is not a user");
		}

		const email = claims.email ?? null;
		return {
			subject: claims.sub,
			sessionId: claims.session_id,
			isAnonymous: claims.is_anonymous === true,
			email: email === null || email.trim() === "" ? null : email,
			emailVerified: claims.email_verified === true,
		};
	};
}

export function supabaseIssuerFromUrl(supabaseUrl: string): string {
	const url = new URL(supabaseUrl);
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new Error("Supabase URL must use http or https");
	}
	return `${url.origin}/auth/v1`;
}

export function supabaseJwksUrlFromEnv(env: {
	readonly SUPABASE_URL?: string;
	readonly SUPABASE_JWKS_URL?: string;
}): string {
	if (env.SUPABASE_JWKS_URL !== undefined && env.SUPABASE_JWKS_URL !== "") {
		return env.SUPABASE_JWKS_URL;
	}
	if (env.SUPABASE_URL === undefined || env.SUPABASE_URL === "") {
		throw new Error("SUPABASE_URL is not configured");
	}
	return `${new URL(env.SUPABASE_URL).origin}/auth/v1/.well-known/jwks.json`;
}

/**
 * Key resolvers cache JWKS and back off on misses. Cache one resolver per URL
 * per isolate so verification does not refetch keys on every exchange.
 */
const remoteKeyResolvers = new Map<string, JWTVerifyGetKey>();

export function getRemoteKeyResolver(jwksUrl: string): JWTVerifyGetKey {
	const cached = remoteKeyResolvers.get(jwksUrl);
	if (cached !== undefined) {
		return cached;
	}

	const resolver = createRemoteJWKSet(new URL(jwksUrl), {
		timeoutDuration: 5_000,
		cooldownDuration: 30_000,
		cacheMaxAge: 600_000,
	});
	remoteKeyResolvers.set(jwksUrl, resolver);
	return resolver;
}
