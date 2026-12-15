import { consumeRateLimit, type Database } from "@fairshare/db";

import { hmacSha256Hex, sha256Hex } from "../auth/tokens";

export interface RateLimitConfig {
	readonly limit: number;
	readonly windowMs: number;
}

export interface RateLimitDecision {
	readonly allowed: boolean;
	readonly remaining: number;
	readonly retryAfterSeconds: number;
}

/**
 * Bounds `/auth/exchange` abuse. 30 exchanges per five minutes per client IP is
 * generous for a real client (one exchange per sign-in or session recovery)
 * while limiting token replay and anonymous-account churn.
 */
export const DEFAULT_EXCHANGE_RATE_LIMIT: RateLimitConfig = {
	limit: 30,
	windowMs: 5 * 60 * 1000,
};

/**
 * Receipt-image uploads write private R2 objects. Twenty per hour per
 * principal is well above hobby usage while bounding storage abuse. Processing
 * is limited separately because it spends OCR provider quota.
 */
export const DEFAULT_SCAN_UPLOAD_RATE_LIMIT: RateLimitConfig = {
	limit: 20,
	windowMs: 60 * 60 * 1000,
};

/** Bounds provider spend independently of uploads and cached successes. */
export const DEFAULT_SCAN_PROCESS_RATE_LIMIT: RateLimitConfig = {
	limit: 20,
	windowMs: 60 * 60 * 1000,
};

/**
 * Join redemption is an unauthenticated secret guess. Twenty attempts per IP
 * per ten minutes is generous for a real joiner and bounds scripted guessing
 * (ADR-0011).
 */
export const DEFAULT_JOIN_IP_RATE_LIMIT: RateLimitConfig = {
	limit: 20,
	windowMs: 10 * 60 * 1000,
};

/**
 * A global per-code attempt limit prevents distributed guessing at one trip
 * code. It is intentionally stricter than a failure-only counter because a
 * failed lookup cannot identify the trip row (ADR-0011).
 */
export const DEFAULT_JOIN_CODE_RATE_LIMIT: RateLimitConfig = {
	limit: 100,
	windowMs: 10 * 60 * 1000,
};

/**
 * Uses Cloudflare's trusted client IP header only. `X-Forwarded-For` is
 * client-controlled and must not be used for security decisions.
 */
export function clientIdentifier(request: Request): string {
	const connectingIp = request.headers.get("CF-Connecting-IP")?.trim();
	return connectingIp === undefined || connectingIp === ""
		? "unknown"
		: connectingIp;
}

/**
 * Hashes a caller identifier before storage. With a pepper configured this is
 * an HMAC, not a plain digest, so the IPv4 space cannot be enumerated from D1.
 */
export async function hashRateLimitIdentifier(
	identifier: string,
	pepper?: string,
): Promise<string> {
	return pepper === undefined || pepper === ""
		? sha256Hex(identifier)
		: hmacSha256Hex(pepper, identifier);
}

/**
 * Fixed-window limiter backed by D1. Identifiers are hashed before storage so
 * raw IP addresses are not persisted. Returns the decision for this request.
 */
export async function checkRateLimit(
	db: Database,
	input: {
		readonly scope: string;
		readonly identifier: string;
		readonly config: RateLimitConfig;
		readonly now: Date;
		readonly pepper?: string;
	},
): Promise<RateLimitDecision> {
	const windowIndex = Math.floor(input.now.getTime() / input.config.windowMs);
	const windowStart = new Date(windowIndex * input.config.windowMs);
	const windowEndsAt = windowStart.getTime() + input.config.windowMs;
	const retryAfterSeconds = Math.max(
		1,
		Math.ceil((windowEndsAt - input.now.getTime()) / 1000),
	);

	const identifierHash = await hashRateLimitIdentifier(
		input.identifier,
		input.pepper,
	);
	const count = await consumeRateLimit(db, {
		key: `${input.scope}:${identifierHash}:${windowIndex}`,
		windowStart,
	});

	return {
		allowed: count <= input.config.limit,
		remaining: Math.max(0, input.config.limit - count),
		retryAfterSeconds,
	};
}
