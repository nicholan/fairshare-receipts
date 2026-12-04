import { describe, expect, test } from "bun:test";

import { isAllowedCaptchaRedirect } from "./captcha-redirect";

describe("isAllowedCaptchaRedirect", () => {
	test("accepts the app's CAPTCHA route", () => {
		expect(isAllowedCaptchaRedirect("mobile://auth/captcha")).toBe(true);
		expect(
			isAllowedCaptchaRedirect("exp://192.168.1.20:8081/--/auth/captcha"),
		).toBe(true);
		expect(
			isAllowedCaptchaRedirect("exps://192.168.1.20:8081/--/auth/captcha"),
		).toBe(true);
	});

	test("rejects other schemes, hosts, and paths", () => {
		for (const value of [
			"https://app.example.com/auth/captcha",
			"mobile://evil/captcha",
			"mobile://auth/other",
			"exp://192.168.1.20:8081/--/evil",
			"evil://auth/captcha",
			"not a url",
		]) {
			expect(isAllowedCaptchaRedirect(value)).toBe(false);
		}
	});
});
