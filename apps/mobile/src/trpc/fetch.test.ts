import { describe, expect, test } from "bun:test";

import { type AuthorizedFetch, createTrpcFetch, toApiPath } from "./fetch";

const API_URL = "https://api.example.com";

describe("toApiPath", () => {
	test("strips the configured API origin and base path", () => {
		expect(
			toApiPath("https://api.example.com/trpc/trip.list?input=%7B%7D", API_URL),
		).toBe("/trpc/trip.list?input=%7B%7D");
		expect(
			toApiPath(
				"https://api.example.com/base/trpc/trip.get?input=x",
				"https://api.example.com/base",
			),
		).toBe("/trpc/trip.get?input=x");
	});

	test("rejects a different origin", () => {
		expect(() =>
			toApiPath("https://evil.example.com/trpc/trip.list", API_URL),
		).toThrow(/origin/);
		expect(() =>
			toApiPath("https://api.example.com.evil.test/trpc/trip.list", API_URL),
		).toThrow(/origin/);
	});

	test("rejects credentials and non-http protocols", () => {
		expect(() =>
			toApiPath("https://user:pass@api.example.com/trpc/trip.list", API_URL),
		).toThrow(/credentials/);
		expect(() =>
			toApiPath("ftp://api.example.com/trpc/trip.list", API_URL),
		).toThrow(/http/);
	});

	test("rejects paths outside the API base and /trpc/", () => {
		expect(() =>
			toApiPath("https://api.example.com/auth/session", API_URL),
		).toThrow(/\/trpc\//);
		expect(() =>
			toApiPath(
				"https://api.example.com/trpc/trip.list",
				"https://api.example.com/base",
			),
		).toThrow(/base path/);
	});
});

describe("createTrpcFetch", () => {
	test("delegates a validated absolute URL to the local-session wrapper", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const authorizedFetch: AuthorizedFetch = async (path, init) => {
			calls.push({ path, init });
			return new Response("ok");
		};
		const adapter = createTrpcFetch(() => authorizedFetch, API_URL);
		const signal = new AbortController().signal;

		await adapter(`${API_URL}/trpc/trip.list?input=%7B%7D`, {
			method: "GET",
			signal,
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.path).toBe("/trpc/trip.list?input=%7B%7D");
		expect(calls[0]?.init?.signal).toBe(signal);
	});

	test("rejects a different origin before calling the wrapper", async () => {
		let called = false;
		const authorizedFetch: AuthorizedFetch = async () => {
			called = true;
			return new Response("ok");
		};
		const adapter = createTrpcFetch(() => authorizedFetch, API_URL);

		await expect(
			adapter("https://evil.example.com/trpc/trip.list"),
		).rejects.toThrow(/origin/);
		expect(called).toBe(false);
	});
});
