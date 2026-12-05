import { env } from "cloudflare:test";
import { expect } from "vitest";
import {
	type createTestApp,
	exchangeRequest,
	readExchange,
	requireToken,
	signSupabaseToken,
	type TestClaims,
} from "./auth-helpers";

export interface TestSession {
	readonly token: string;
	readonly principalId: string;
}

/** Exchanges a Supabase token for a local session, defaulting to a guest. */
export async function createSession(
	app: ReturnType<typeof createTestApp>,
	claims: TestClaims = {},
): Promise<TestSession> {
	const response = await app.request(
		"/auth/exchange",
		exchangeRequest(await signSupabaseToken(claims)).init,
		env,
	);
	expect(response.status).toBe(200);
	const body = await readExchange(response);
	return { token: requireToken(body), principalId: body.principal.id };
}

export async function trpcGet(
	app: ReturnType<typeof createTestApp>,
	token: string,
	path: string,
	input?: unknown,
): Promise<Response> {
	const query =
		input === undefined
			? ""
			: `?input=${encodeURIComponent(JSON.stringify(input))}`;
	return app.request(
		`/trpc/${path}${query}`,
		{ headers: { Authorization: `Bearer ${token}` } },
		env,
	);
}

export async function trpcPost(
	app: ReturnType<typeof createTestApp>,
	token: string,
	path: string,
	input: unknown,
	headers: Record<string, string> = {},
): Promise<Response> {
	return app.request(
		`/trpc/${path}`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${token}`,
				...headers,
			},
			body: JSON.stringify(input),
		},
		env,
	);
}

export async function readSuccess<T>(response: Response): Promise<T> {
	const body = (await response.json()) as {
		result?: { data?: unknown };
	};
	if (body.result?.data === undefined) {
		throw new Error(`Expected a tRPC success response, got ${response.status}`);
	}
	return body.result.data as T;
}

export interface TrpcErrorResponse {
	readonly error: {
		readonly message: string;
		readonly data: {
			readonly code: string;
			readonly httpStatus: number;
			readonly apiError?: {
				readonly code: string;
				readonly message: string;
				readonly retryAfterSeconds?: number;
			};
		};
	};
}

export async function readTrpcError(
	response: Response,
): Promise<TrpcErrorResponse> {
	return (await response.json()) as TrpcErrorResponse;
}
