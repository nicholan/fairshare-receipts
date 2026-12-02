import { consumeRateLimit, type Database } from "@fairshare/db";

import { sha256Hex } from "../auth/tokens";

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
	},
): Promise<RateLimitDecision> {
	const windowIndex = Math.floor(input.now.getTime() / input.config.windowMs);
	const windowStart = new Date(windowIndex * input.config.windowMs);
	const windowEndsAt = windowStart.getTime() + input.config.windowMs;
	const retryAfterSeconds = Math.max(
		1,
		Math.ceil((windowEndsAt - input.now.getTime()) / 1000),
	);

	const identifierHash = await sha256Hex(input.identifier);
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
