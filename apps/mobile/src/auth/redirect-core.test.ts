import { describe, expect, test } from "bun:test";

import { buildAuthRedirectUrl, type RedirectContext } from "./redirect-core";

function context(overrides: Partial<RedirectContext> = {}): RedirectContext {
	return {
		platform: "native",
		expoGo: false,
		scheme: "mobile",
		expoUrl: (path) => `https://app.example.com${path}`,
		...overrides,
	};
}

describe("buildAuthRedirectUrl", () => {
	test("uses the absolute web URL", () => {
		expect(
			buildAuthRedirectUrl("auth/callback", context({ platform: "web" })),
		).toBe("https://app.example.com/auth/callback");
	});

	test("uses a hostless custom scheme for native builds", () => {
		expect(buildAuthRedirectUrl("auth/callback", context())).toBe(
			"mobile://auth/callback",
		);
	});

	test("normalizes leading slashes before joining", () => {
		expect(buildAuthRedirectUrl("/auth/captcha", context())).toBe(
			"mobile://auth/captcha",
		);
	});

	test("uses the Expo URL only in Expo Go", () => {
		expect(
			buildAuthRedirectUrl(
				"auth/callback",
				context({
					expoGo: true,
					expoUrl: (path) => `exp://192.168.1.20:8081/--${path}`,
				}),
			),
		).toBe("exp://192.168.1.20:8081/--/auth/callback");
	});

	test("appends an encoded nonce to web and Expo URLs", () => {
		const web = buildAuthRedirectUrl(
			"auth/captcha",
			context({ platform: "web" }),
			"nonce value&x",
		);
		const parsed = new URL(web);
		expect(parsed.searchParams.get("nonce")).toBe("nonce value&x");

		const native = buildAuthRedirectUrl(
			"auth/captcha",
			context(),
			"nonce value&x",
		);
		expect(native).toBe("mobile://auth/captcha?nonce=nonce%20value%26x");
	});
});
