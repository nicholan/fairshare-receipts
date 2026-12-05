import { ApiClientError } from "../auth/errors";
import { toApiClientError } from "./errors";

const MAX_QUERY_RETRIES = 2;
const BASE_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 10_000;

/**
 * Retries transient failures only. Authentication, authorization, missing
 * resources, validation, and rate limits are final; the local-session wrapper
 * already performed the single permitted 401 refresh.
 */
export function shouldRetryQuery(
	failureCount: number,
	error: unknown,
): boolean {
	if (failureCount >= MAX_QUERY_RETRIES) {
		return false;
	}
	const normalized = toApiClientError(error);
	if (!(normalized instanceof ApiClientError)) {
		return false;
	}
	if (normalized.kind === "network") {
		return true;
	}
	return normalized.status !== null && normalized.status >= 500;
}

export function queryRetryDelay(attempt: number): number {
	return Math.min(BASE_RETRY_DELAY_MS * 2 ** attempt, MAX_RETRY_DELAY_MS);
}
