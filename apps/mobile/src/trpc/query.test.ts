import { describe, expect, test } from "bun:test";
import { ApiClientError } from "../auth/errors";
import { createQueryClient } from "./query-client";
import { queryRetryDelay, shouldRetryQuery } from "./retry";

function httpError(status: number): ApiClientError {
	return new ApiClientError("http", {
		message: "request failed",
		userMessage: "Request failed.",
		status,
	});
}

describe("shouldRetryQuery", () => {
	test("retries transient network and 5xx failures twice", () => {
		const network = new ApiClientError("network", {
			message: "offline",
			userMessage: "Offline.",
		});

		expect(shouldRetryQuery(0, network)).toBe(true);
		expect(shouldRetryQuery(1, httpError(503))).toBe(true);
		expect(shouldRetryQuery(2, httpError(503))).toBe(false);
	});

	test("does not retry client, auth, or unknown failures", () => {
		expect(shouldRetryQuery(0, httpError(401))).toBe(false);
		expect(shouldRetryQuery(0, httpError(403))).toBe(false);
		expect(shouldRetryQuery(0, httpError(404))).toBe(false);
		expect(shouldRetryQuery(0, httpError(429))).toBe(false);
		expect(shouldRetryQuery(0, new Error("boom"))).toBe(false);
	});

	test("backs off with a maximum delay", () => {
		expect(queryRetryDelay(0)).toBe(1_000);
		expect(queryRetryDelay(3)).toBe(8_000);
		expect(queryRetryDelay(10)).toBe(10_000);
	});
});

describe("createQueryClient", () => {
	test("keeps trip state in memory and never retries mutations", () => {
		const client = createQueryClient();
		const defaults = client.getDefaultOptions();

		expect(defaults.queries?.staleTime).toBe(30_000);
		expect(defaults.queries?.gcTime).toBe(5 * 60_000);
		expect(defaults.mutations?.retry).toBe(0);
		client.clear();
	});
});
