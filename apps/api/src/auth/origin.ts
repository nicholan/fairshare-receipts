import { ApiError } from "../http/errors";
import type { AppContext } from "../types";

/**
 * Comma-separated origins from configuration. Values are normalized to scheme +
 * host + port so a trailing slash in config cannot silently reject browsers.
 */
export function parseAllowedOrigins(
	value: string | undefined,
): readonly string[] {
	if (value === undefined) {
		return [];
	}
	const origins: string[] = [];
	for (const part of value.split(",")) {
		const trimmed = part.trim();
		if (trimmed === "") {
			continue;
		}
		try {
			const normalized = new URL(trimmed).origin;
			if (normalized !== "null" && !origins.includes(normalized)) {
				origins.push(normalized);
			}
		} catch {
			// Ignore malformed configuration entries; an empty list fails closed.
		}
	}
	return origins;
}

/**
 * CSRF / origin guard for state changes carrying the ambient session cookie.
 * Requests without an explicit, allowed Origin are rejected; bearer-only
 * clients do not rely on ambient credentials and are not subject to this check.
 */
export function assertAllowedOrigin(
	c: AppContext,
	allowedOrigins: readonly string[],
): void {
	const origin = c.req.header("Origin");
	if (origin === undefined || !allowedOrigins.includes(origin)) {
		throw new ApiError(
			403,
			"origin_not_allowed",
			"Request origin is not allowed",
		);
	}
}
