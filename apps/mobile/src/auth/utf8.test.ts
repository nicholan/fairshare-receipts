import { describe, expect, test } from "bun:test";

import { splitUtf8, utf8ByteLength } from "./utf8";

describe("utf8ByteLength", () => {
	test("counts UTF-8 bytes, not UTF-16 code units", () => {
		expect(utf8ByteLength("abc")).toBe(3);
		expect(utf8ByteLength("é")).toBe(2);
		expect(utf8ByteLength("€")).toBe(3);
		expect(utf8ByteLength("😀")).toBe(4);
	});

	test("returns zero for the empty string", () => {
		expect(utf8ByteLength("")).toBe(0);
	});
});

describe("splitUtf8", () => {
	test("never splits a multi-byte code point", () => {
		const chunks = splitUtf8("aé€😀b", 4);
		expect(chunks.join("")).toBe("aé€😀b");
		for (const chunk of chunks) {
			expect(utf8ByteLength(chunk)).toBeLessThanOrEqual(4);
			expect(chunk).not.toContain("\uFFFD");
		}
		expect(chunks).toEqual(["aé", "€", "😀", "b"]);
	});

	test("keeps an empty value readable as one chunk", () => {
		expect(splitUtf8("", 1800)).toEqual([""]);
	});

	test("rejects a limit that cannot hold one code point", () => {
		expect(() => splitUtf8("abc", 3)).toThrow();
	});

	test("round-trips a string at the chunk boundary", () => {
		const value = `${"a".repeat(1799)}😀`;
		const chunks = splitUtf8(value, 1800);
		expect(chunks.join("")).toBe(value);
		expect(utf8ByteLength(chunks[0] ?? "")).toBeLessThanOrEqual(1800);
		expect(utf8ByteLength(chunks[1] ?? "")).toBe(4);
	});
});
