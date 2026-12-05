import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The package boundary is architectural (ADR-0009), and a mobile typecheck can
 * hide a database type import because `skipLibCheck` is enabled. This guard
 * makes the forbidden dependency list executable.
 */
const FORBIDDEN_SPECIFIERS = [
	"@fairshare/db",
	"drizzle-orm",
	"hono",
	"cloudflare:",
	"apps/",
	"react",
	"react-native",
	"expo",
] as const;

function sourceFiles(directory: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			files.push(...sourceFiles(path));
			continue;
		}
		if (
			entry.isFile() &&
			entry.name.endsWith(".ts") &&
			!entry.name.endsWith(".test.ts")
		) {
			files.push(path);
		}
	}
	return files;
}

function importSpecifiers(source: string): string[] {
	const specifiers: string[] = [];
	const pattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\1/g;
	for (const match of source.matchAll(pattern)) {
		const specifier = match[2];
		if (specifier !== undefined) {
			specifiers.push(specifier);
		}
	}
	return specifiers;
}

describe("package purity", () => {
	test("does not import server, database, UI, or application code", () => {
		const directory = join(import.meta.dir);
		const violations: string[] = [];

		for (const file of sourceFiles(directory)) {
			const source = readFileSync(file, "utf8");
			for (const specifier of importSpecifiers(source)) {
				if (
					FORBIDDEN_SPECIFIERS.some(
						(forbidden) =>
							specifier === forbidden || specifier.startsWith(`${forbidden}/`),
					)
				) {
					violations.push(`${file}: ${specifier}`);
				}
			}
		}

		expect(violations).toEqual([]);
	});
});
