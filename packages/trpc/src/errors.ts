import type { ApiErrorCode } from "@fairshare/shared";
import type { TRPCError } from "@trpc/server";

/**
 * tRPC has its own outer error envelope, but domain clients branch on the same
 * stable codes as the REST auth API. This mapping is the only place where the
 * two vocabularies meet (ADR-0009).
 */
const API_CODE_BY_TRPC_CODE: Partial<Record<TRPCError["code"], ApiErrorCode>> =
	{
		PARSE_ERROR: "bad_request",
		BAD_REQUEST: "bad_request",
		UNAUTHORIZED: "unauthorized",
		FORBIDDEN: "forbidden",
		NOT_FOUND: "not_found",
		CONFLICT: "conflict",
		PRECONDITION_FAILED: "conflict",
		PAYLOAD_TOO_LARGE: "payload_too_large",
		UNSUPPORTED_MEDIA_TYPE: "unsupported_media_type",
		TOO_MANY_REQUESTS: "rate_limited",
		UNPROCESSABLE_CONTENT: "bad_request",
		METHOD_NOT_SUPPORTED: "bad_request",
		NOT_IMPLEMENTED: "bad_request",
	};

export function toApiErrorCode(code: TRPCError["code"]): ApiErrorCode {
	return API_CODE_BY_TRPC_CODE[code] ?? "internal_error";
}

export function getRetryAfterSeconds(error: TRPCError): number | undefined {
	const cause = error.cause;
	if (typeof cause !== "object" || cause === null) {
		return undefined;
	}
	const value = (cause as { readonly retryAfterSeconds?: unknown })
		.retryAfterSeconds;
	return typeof value === "number" && Number.isInteger(value) && value > 0
		? value
		: undefined;
}

/**
 * Client-safe message for an error. Internal and input-validation failures are
 * deliberately generic: tRPC's defaults can include SQL details, variable
 * values, validator issues, and stacks.
 */
export function toPublicMessage(code: ApiErrorCode, fallback: string): string {
	switch (code) {
		case "internal_error":
			return "Internal server error";
		case "bad_request":
			return "Request is invalid";
		case "unauthorized":
			return "Authentication required";
		case "forbidden":
			return "You are not allowed to do that";
		case "not_found":
			return fallback;
		case "conflict":
			return fallback;
		case "rate_limited":
			return fallback;
		case "payload_too_large":
			return "Request is too large";
		case "unsupported_media_type":
			return "Unsupported request content type";
		case "origin_not_allowed":
			return fallback;
	}
}
