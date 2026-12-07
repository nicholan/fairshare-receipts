import { describe, expect, test } from "bun:test";

import { isPublicAuthPath } from "./public-paths";

describe("signed-out route guard", () => {
	test("allows the front page and auth flows", () => {
		expect(isPublicAuthPath("/")).toBe(true);
		expect(isPublicAuthPath("/auth/sign-in")).toBe(true);
		expect(isPublicAuthPath("/auth/callback")).toBe(true);
		expect(isPublicAuthPath("/auth/captcha")).toBe(true);
	});

	test("rejects app routes", () => {
		expect(isPublicAuthPath("/trips")).toBe(false);
		expect(isPublicAuthPath("/trip/new")).toBe(false);
		expect(isPublicAuthPath("/trip/join")).toBe(false);
		expect(isPublicAuthPath("/trip/trip_1")).toBe(false);
		expect(isPublicAuthPath("/trip/trip_1/balances")).toBe(false);
		expect(isPublicAuthPath("/receipt/receipt_1")).toBe(false);
	});
});
