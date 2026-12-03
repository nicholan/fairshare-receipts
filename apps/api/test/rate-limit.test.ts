import { describe, expect, it } from "vitest";

import {
	clientIdentifier,
	hashRateLimitIdentifier,
} from "../src/http/rate-limit";

describe("rate-limit identifiers", () => {
	it("uses only Cloudflare's trusted client IP header", () => {
		const request = new Request("https://api.example.com/auth/exchange", {
			headers: {
				"CF-Connecting-IP": " 203.0.113.10 ",
				"X-Forwarded-For": "198.51.100.20",
			},
		});
		expect(clientIdentifier(request)).toBe("203.0.113.10");

		const untrusted = new Request("https://api.example.com/auth/exchange", {
			headers: { "X-Forwarded-For": "198.51.100.20" },
		});
		expect(clientIdentifier(untrusted)).toBe("unknown");
	});

	it("hashes deterministically with and without a pepper", async () => {
		const plain = await hashRateLimitIdentifier("203.0.113.10");
		expect(plain).toMatch(/^[0-9a-f]{64}$/);
		expect(await hashRateLimitIdentifier("203.0.113.10")).toBe(plain);

		const peppered = await hashRateLimitIdentifier(
			"203.0.113.10",
			"test-pepper",
		);
		expect(peppered).toMatch(/^[0-9a-f]{64}$/);
		expect(peppered).not.toBe(plain);
		expect(await hashRateLimitIdentifier("203.0.113.10", "test-pepper")).toBe(
			peppered,
		);
	});
});
