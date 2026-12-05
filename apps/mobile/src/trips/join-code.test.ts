import { describe, expect, test } from "bun:test";

import { isCompleteJoinCode, normalizeJoinCodeDraft } from "./join-code";

describe("normalizeJoinCodeDraft", () => {
	test("uppercases, filters ambiguous characters, and caps the length", () => {
		expect(normalizeJoinCodeDraft(" ab-c0o1il23 ")).toBe("ABCL23");
		expect(normalizeJoinCodeDraft("abcdefghij")).toBe("ABCDEF");
	});

	test("detects a complete code", () => {
		expect(isCompleteJoinCode("ABC234")).toBe(true);
		expect(isCompleteJoinCode("ABC23")).toBe(false);
	});
});
