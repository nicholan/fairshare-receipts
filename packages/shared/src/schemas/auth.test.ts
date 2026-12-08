import { describe, expect, test } from "bun:test";
import * as v from "valibot";

import {
	apiErrorSchema,
	authExchangeInputSchema,
	authExchangeResponseSchema,
	authSessionListResponseSchema,
	authSessionResponseSchema,
	authSessionRevokeInputSchema,
	guestDeviceLinkInputSchema,
	guestDeviceTokenCreateResponseSchema,
	magicLinkEmailSchema,
} from "./index";

describe("magicLinkEmailSchema", () => {
	test("trims and lowercases a valid address", () => {
		const parsed = v.safeParse(magicLinkEmailSchema, "  Person@Example.COM ");
		expect(parsed.success).toBe(true);
		expect(parsed.success ? parsed.output : null).toBe("person@example.com");
	});

	test("rejects an empty, malformed, or oversized address", () => {
		for (const input of [
			"",
			"not-an-email",
			"@example.com",
			`${"a".repeat(320)}@example.com`,
		]) {
			expect(v.safeParse(magicLinkEmailSchema, input).success).toBe(false);
		}
	});
});

describe("authExchangeInputSchema", () => {
	test("accepts a token with an explicit transport", () => {
		const input = {
			accessToken: "x".repeat(40),
			transport: "cookie",
		};
		expect(v.safeParse(authExchangeInputSchema, input).success).toBe(true);
	});

	test("rejects a missing or unknown transport", () => {
		const token = "x".repeat(40);
		expect(
			v.safeParse(authExchangeInputSchema, { accessToken: token }).success,
		).toBe(false);
		expect(
			v.safeParse(authExchangeInputSchema, {
				accessToken: token,
				transport: "localStorage",
			}).success,
		).toBe(false);
	});

	test("rejects an empty or oversized token", () => {
		expect(
			v.safeParse(authExchangeInputSchema, {
				accessToken: "",
				transport: "bearer",
			}).success,
		).toBe(false);
		expect(
			v.safeParse(authExchangeInputSchema, {
				accessToken: "x".repeat(9000),
				transport: "bearer",
			}).success,
		).toBe(false);
	});
});

describe("auth response schemas", () => {
	const session = {
		expiresAt: "2026-12-02T12:00:00.000Z",
		absoluteExpiresAt: "2027-03-02T12:00:00.000Z",
	};

	test("parses a cookie exchange response without a token", () => {
		const parsed = v.safeParse(authExchangeResponseSchema, {
			principal: { id: "principal_1", kind: "guest" },
			session,
			merge: null,
		});
		expect(parsed.success).toBe(true);
	});

	test("parses a bearer exchange response with a merge result", () => {
		const parsed = v.safeParse(authExchangeResponseSchema, {
			principal: { id: "principal_1", kind: "account" },
			session,
			token: "session-token",
			merge: { movedMemberIds: ["member_1"], conflictMemberIds: [] },
		});
		expect(parsed.success).toBe(true);
	});

	test("rejects an unknown principal kind and non-ISO timestamps", () => {
		expect(
			v.safeParse(authExchangeResponseSchema, {
				principal: { id: "principal_1", kind: "admin" },
				session,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(authSessionResponseSchema, {
				principal: { id: "principal_1", kind: "guest" },
				session: { ...session, expiresAt: "tomorrow" },
			}).success,
		).toBe(false);
	});
});

describe("apiErrorSchema", () => {
	test("parses known error codes and an optional retry hint", () => {
		expect(
			v.safeParse(apiErrorSchema, {
				error: {
					code: "rate_limited",
					message: "Too many attempts",
					retryAfterSeconds: 30,
				},
			}).success,
		).toBe(true);
		for (const code of [
			"payload_too_large",
			"unsupported_media_type",
			"origin_not_allowed",
		]) {
			expect(
				v.safeParse(apiErrorSchema, {
					error: { code, message: "Request rejected" },
				}).success,
			).toBe(true);
		}
	});

	test("rejects unknown codes and non-positive retry hints", () => {
		expect(
			v.safeParse(apiErrorSchema, {
				error: { code: "teapot", message: "Nope" },
			}).success,
		).toBe(false);
		expect(
			v.safeParse(apiErrorSchema, {
				error: {
					code: "rate_limited",
					message: "Too many attempts",
					retryAfterSeconds: 0,
				},
			}).success,
		).toBe(false);
	});
});

describe("guest device link contracts", () => {
	const token = "a".repeat(43);

	test("accepts a 32-byte base64url token and transports", () => {
		expect(
			v.parse(guestDeviceLinkInputSchema, {
				token,
				transport: "bearer",
			}),
		).toEqual({ token, transport: "bearer" });
		expect(
			v.parse(guestDeviceTokenCreateResponseSchema, {
				token,
				expiresAt: "2026-12-08T12:10:00.000Z",
			}),
		).toMatchObject({ token });
	});

	test("rejects short tokens and unknown transports", () => {
		expect(() =>
			v.parse(guestDeviceLinkInputSchema, {
				token: "short",
				transport: "bearer",
			}),
		).toThrow();
		expect(() =>
			v.parse(guestDeviceLinkInputSchema, {
				token,
				transport: "header",
			}),
		).toThrow();
	});
});

describe("session management contracts", () => {
	test("parses a session list with a current marker", () => {
		expect(
			v.parse(authSessionListResponseSchema, {
				sessions: [
					{
						id: "session_1",
						createdAt: "2026-12-08T10:00:00.000Z",
						lastSeenAt: "2026-12-08T10:01:00.000Z",
						expiresAt: "2027-01-07T10:01:00.000Z",
						absoluteExpiresAt: "2027-03-08T10:00:00.000Z",
						current: true,
					},
				],
			}),
		).toMatchObject({ sessions: [{ current: true }] });
		expect(
			v.parse(authSessionRevokeInputSchema, { sessionId: "session_2" }),
		).toEqual({ sessionId: "session_2" });
	});

	test("rejects a malformed session", () => {
		expect(() =>
			v.parse(authSessionListResponseSchema, {
				sessions: [{ id: "session_1", current: true }],
			}),
		).toThrow();
		expect(() =>
			v.parse(authSessionRevokeInputSchema, { sessionId: "" }),
		).toThrow();
	});
});
