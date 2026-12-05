import { describe, expect, test } from "bun:test";
import { TRPCClientError } from "@trpc/client";

import { ApiClientError } from "../auth/errors";
import {
	describeDomainError,
	describeJoinError,
	toApiClientError,
} from "./errors";

function trpcError(data: {
	readonly httpStatus: number;
	readonly apiError?: { readonly code: string; readonly message: string };
}): TRPCClientError<never> {
	return TRPCClientError.from({
		error: {
			code: -32600,
			message: "wire message",
			data,
		},
	});
}

describe("toApiClientError", () => {
	test("maps the shared tRPC error payload to an ApiClientError", () => {
		const error = toApiClientError(
			trpcError({
				httpStatus: 404,
				apiError: { code: "not_found", message: "Trip not found" },
			}),
		);

		expect(error).toBeInstanceOf(ApiClientError);
		expect(error?.kind).toBe("http");
		expect(error?.status).toBe(404);
		expect(error?.code).toBe("not_found");
		expect(error?.userMessage).toBe("Trip not found");
	});

	test("preserves a wrapped local-session failure", () => {
		const network = new ApiClientError("network", {
			message: "Network request failed",
			userMessage: "Check your connection.",
		});
		const wrapped = TRPCClientError.from(network);

		expect(toApiClientError(wrapped)).toBe(network);
	});

	test("returns null for non-tRPC errors", () => {
		expect(toApiClientError(new Error("boom"))).toBeNull();
	});

	test("maps a missing shared payload to invalid_response", () => {
		const error = toApiClientError(trpcError({ httpStatus: 500 }));

		expect(error?.kind).toBe("invalid_response");
		expect(error?.status).toBe(500);
	});
});

describe("describeDomainError", () => {
	test("uses domain copy for trip access failures", () => {
		expect(
			describeDomainError(
				trpcError({
					httpStatus: 404,
					apiError: { code: "not_found", message: "Trip not found" },
				}),
			),
		).toBe("That trip wasn't found, or you no longer have access.");
		expect(
			describeDomainError(
				trpcError({
					httpStatus: 403,
					apiError: { code: "forbidden", message: "Forbidden" },
				}),
			),
		).toBe("You don't have access to that trip.");
	});

	test("uses join-specific copy for a generic not_found", () => {
		expect(
			describeJoinError(
				trpcError({
					httpStatus: 404,
					apiError: {
						code: "not_found",
						message: "That join code is not valid or has expired",
					},
				}),
			),
		).toBe("That join code is not valid or has expired.");
	});

	test("falls back to the shared auth error copy", () => {
		expect(
			describeDomainError(
				new ApiClientError("network", {
					message: "Network request failed",
					userMessage: "Check your connection.",
				}),
			),
		).toBe(
			"Cannot reach the FairShare API. Check your connection and try again.",
		);
	});
});
