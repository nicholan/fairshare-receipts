import { describe, expect, test } from "bun:test";

import { planAuthCallback } from "./callback-params";

describe("planAuthCallback", () => {
	test("accepts and trims a PKCE authorization code", () => {
		expect(planAuthCallback({ code: "  auth-code  " })).toEqual({
			kind: "pkce",
			code: "auth-code",
		});
	});

	test("rejects token_hash links, even when a code is also present", () => {
		expect(planAuthCallback({ tokenHash: "hash" })).toMatchObject({
			kind: "error",
		});
		expect(planAuthCallback({ code: "code", tokenHash: "hash" })).toMatchObject(
			{ kind: "error" },
		);
	});

	test("surfaces callback errors before looking for a code", () => {
		expect(
			planAuthCallback({ error: "access_denied", code: "unused" }),
		).toEqual({
			kind: "error",
			message: "Sign-in was cancelled.",
		});
	});

	test("reports a missing code", () => {
		expect(planAuthCallback({})).toMatchObject({ kind: "error" });
	});
});
