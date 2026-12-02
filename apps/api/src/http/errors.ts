import type { ApiErrorBody, ApiErrorCode } from "@fairshare/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface ApiErrorOptions {
	readonly retryAfterSeconds?: number;
	readonly cause?: unknown;
}

/**
 * An expected, client-safe API failure. Unexpected errors must not be wrapped
 * in this class: the top-level handler reports only a generic message for them.
 */
export class ApiError extends Error {
	readonly status: ContentfulStatusCode;
	readonly code: ApiErrorCode;
	readonly retryAfterSeconds: number | undefined;

	constructor(
		status: ContentfulStatusCode,
		code: ApiErrorCode,
		message: string,
		options: ApiErrorOptions = {},
	) {
		super(
			message,
			options.cause === undefined ? undefined : { cause: options.cause },
		);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.retryAfterSeconds = options.retryAfterSeconds;
	}
}

export function apiErrorBody(error: ApiError): ApiErrorBody {
	return {
		error: {
			code: error.code,
			message: error.message,
			...(error.retryAfterSeconds === undefined
				? {}
				: { retryAfterSeconds: error.retryAfterSeconds }),
		},
	};
}
