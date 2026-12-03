import type { BaseIssue, BaseSchema, InferOutput } from "valibot";
import { safeParse } from "valibot";

import type { AppContext } from "../types";
import { ApiError } from "./errors";

/**
 * Reads and validates a JSON request body at the trust boundary. Malformed
 * JSON and schema failures both return `bad_request`; validation details stay
 * on the server so error messages cannot leak payload contents.
 */
export async function parseJsonBody<
	TSchema extends BaseSchema<unknown, unknown, BaseIssue<unknown>>,
>(c: AppContext, schema: TSchema): Promise<InferOutput<TSchema>> {
	const contentType = c.req
		.header("content-type")
		?.split(";")[0]
		?.trim()
		.toLowerCase();
	if (contentType !== "application/json") {
		throw new ApiError(
			415,
			"unsupported_media_type",
			"Content-Type must be application/json",
		);
	}

	let input: unknown;
	try {
		input = await c.req.json();
	} catch {
		throw new ApiError(400, "bad_request", "Request body must be valid JSON");
	}

	const result = safeParse(schema, input);
	if (!result.success) {
		throw new ApiError(400, "bad_request", "Request body is invalid");
	}
	return result.output;
}
