import { apiErrorInfoSchema } from "@fairshare/shared";
import { TRPCClientError } from "@trpc/client";
import * as v from "valibot";

import {
	ApiClientError,
	AuthFlowError,
	describeAuthError,
} from "../auth/errors";

function trpcStatus(error: TRPCClientError<never>): number | null {
	const data = error.data as { readonly httpStatus?: unknown } | null;
	return typeof data?.httpStatus === "number" ? data.httpStatus : null;
}

/**
 * Normalizes a tRPC failure into the existing client error type. The tRPC
 * client stays the transport; screens and the Query retry policy branch on the
 * same `ApiClientError` codes as the auth API (ADR-0009).
 *
 * Returns null for errors that are not tRPC failures so callers can fall back
 * to the auth error description.
 */
export function toApiClientError(error: unknown): ApiClientError | null {
	if (error instanceof ApiClientError) {
		return error;
	}
	if (!(error instanceof TRPCClientError)) {
		return null;
	}
	if (error.cause instanceof ApiClientError) {
		return error.cause;
	}
	if (error.cause instanceof AuthFlowError) {
		return new ApiClientError("http", {
			message: "Local session refresh failed",
			userMessage: error.cause.userMessage,
			status: 401,
			code: "unauthorized",
			cause: error,
		});
	}

	const data = error.data as { readonly apiError?: unknown } | null;
	const parsed = v.safeParse(apiErrorInfoSchema, data?.apiError);
	if (!parsed.success) {
		return new ApiClientError("invalid_response", {
			message: "tRPC response did not include the shared error contract",
			userMessage: "The API returned an unexpected response.",
			status: trpcStatus(error) ?? undefined,
			cause: error,
		});
	}

	return new ApiClientError("http", {
		message: parsed.output.message,
		userMessage: parsed.output.message,
		status: trpcStatus(error) ?? undefined,
		code: parsed.output.code,
		retryAfterSeconds: parsed.output.retryAfterSeconds,
		cause: error,
	});
}

/**
 * User-facing copy for a domain failure. `forbidden` is intercepted because
 * the auth copy for that code refers to a deleted account, not trip access.
 */
/**
 * Join failures use a generic `not_found` so a client cannot distinguish a
 * missing code from an expired or per-code-limited one. Give the joiner the
 * code-specific copy for that case.
 */
export function describeJoinError(error: unknown): string {
	const normalized = toApiClientError(error);
	if (normalized?.code === "not_found") {
		return "That join code is not valid or has expired.";
	}
	return describeDomainError(error);
}

export function describeDomainError(error: unknown): string {
	const normalized = toApiClientError(error);
	if (normalized === null) {
		return describeAuthError(error);
	}

	switch (normalized.code) {
		case "not_found":
			return "That trip wasn't found, or you no longer have access.";
		case "forbidden":
			return "You don't have access to that trip.";
		case "conflict":
			return "That change conflicts with the current trip. Refresh and try again.";
		case "bad_request":
			return "Check the details and try again.";
		default:
			return describeAuthError(normalized);
	}
}
