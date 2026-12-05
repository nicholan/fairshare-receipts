import * as v from "valibot";

/**
 * Stable, machine-readable API error codes. The human-readable `message` is
 * informational only; clients branch on `code`.
 */
export const apiErrorCodeSchema = v.picklist([
	"bad_request",
	"unauthorized",
	"forbidden",
	"origin_not_allowed",
	"not_found",
	"conflict",
	"payload_too_large",
	"unsupported_media_type",
	"rate_limited",
	"internal_error",
]);

/**
 * Stable error details shared by the REST envelope and tRPC's
 * `error.data.apiError` payload. The two transports have different outer
 * shapes, but clients branch on the same code vocabulary.
 */
export const apiErrorInfoSchema = v.object({
	code: apiErrorCodeSchema,
	message: v.string(),
	/** Present for `rate_limited`; mirrors the `Retry-After` header. */
	retryAfterSeconds: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

/**
 * The JSON body returned for every non-success REST API response. Domain
 * procedures return tRPC's error shape and put this object in
 * `error.data.apiError` (ADR-0009).
 */
export const apiErrorSchema = v.object({
	error: apiErrorInfoSchema,
});

export type ApiErrorCode = v.InferOutput<typeof apiErrorCodeSchema>;

export type ApiErrorInfo = v.InferOutput<typeof apiErrorInfoSchema>;

export type ApiErrorBody = v.InferOutput<typeof apiErrorSchema>;
