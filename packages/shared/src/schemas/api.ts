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
 * The JSON body returned for every non-success API response. Keeping one
 * envelope from the first endpoint avoids a later breaking change.
 */
export const apiErrorSchema = v.object({
	error: v.object({
		code: apiErrorCodeSchema,
		message: v.string(),
		/** Present for `rate_limited`; mirrors the `Retry-After` header. */
		retryAfterSeconds: v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1)),
		),
	}),
});

export type ApiErrorCode = v.InferOutput<typeof apiErrorCodeSchema>;

export type ApiErrorBody = v.InferOutput<typeof apiErrorSchema>;
