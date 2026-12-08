import {
	type ApiErrorBody,
	type AuthExchangeResponse,
	type AuthSessionListResponse,
	type AuthSessionResponse,
	type AuthSessionRevokeOthersResponse,
	type AuthTransport,
	apiErrorSchema,
	authExchangeResponseSchema,
	authSessionListResponseSchema,
	authSessionResponseSchema,
	authSessionRevokeOthersResponseSchema,
	type GuestDeviceTokenCreateResponse,
	guestDeviceTokenCreateResponseSchema,
} from "@fairshare/shared";
import { safeParse } from "valibot";

import { getAuthConfig } from "./config";
import { ApiClientError } from "./errors";
import { utf8ByteLength } from "./utf8";

/**
 * Mirrors the server's `/auth/exchange` cap. The access token is at most 8 KiB
 * by schema, so a valid request is comfortably below this; the guard makes the
 * contract explicit and prevents a future field from silently outgrowing it.
 */
export const AUTH_EXCHANGE_MAX_BODY_BYTES = 16 * 1024;

/**
 * Exchanges a Supabase access token for a local session. This is the only
 * client function that accepts a Supabase token; it is never a general-purpose
 * API helper.
 */
export async function exchangeSupabaseToken(input: {
	readonly accessToken: string;
	readonly transport: AuthTransport;
	/** Native guest session to merge when signing in to an account. */
	readonly localToken: string | null;
}): Promise<AuthExchangeResponse> {
	const body = JSON.stringify({
		accessToken: input.accessToken,
		transport: input.transport,
	});
	if (utf8ByteLength(body) > AUTH_EXCHANGE_MAX_BODY_BYTES) {
		throw new ApiClientError("http", {
			message: "Exchange request exceeded the 16 KiB limit",
			userMessage:
				"The sign-in request was too large. Update the app and try again.",
			status: 413,
			code: "payload_too_large",
		});
	}

	const headers: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
	};
	if (input.transport === "bearer" && input.localToken !== null) {
		// A guest signing in to an account must present the guest's local
		// session so the server can merge memberships. This is the local token,
		// never the Supabase token under a different name.
		headers.Authorization = `Bearer ${input.localToken}`;
	}

	const response = await send(
		"/auth/exchange",
		{ method: "POST", headers, body },
		// Native bearer requests carry no ambient cookie; web cookie
		// transport relies on the browser's credentialed request.
		input.transport === "cookie",
	);

	if (!response.ok) {
		throw await readApiError(response);
	}

	const parsed = safeParse(
		authExchangeResponseSchema,
		await readJson(response),
	);
	if (!parsed.success) {
		throw invalidResponse();
	}
	if (input.transport === "bearer" && parsed.output.token === undefined) {
		throw invalidResponse();
	}
	if (input.transport === "cookie" && parsed.output.token !== undefined) {
		throw invalidResponse();
	}
	return parsed.output;
}

/**
 * Creates a one-time token that lets another device add a concurrent session
 * for the same guest principal. Guest-only; the server rejects accounts.
 */
export async function createGuestDeviceToken(input: {
	readonly localToken: string | null;
	readonly transport: AuthTransport;
}): Promise<GuestDeviceTokenCreateResponse> {
	const response = await send(
		"/auth/guest-device-token",
		{
			method: "POST",
			headers: withLocalAuthorization(input.localToken),
		},
		input.transport === "cookie",
	);
	if (!response.ok) {
		throw await readApiError(response);
	}
	const parsed = safeParse(
		guestDeviceTokenCreateResponseSchema,
		await readJson(response),
	);
	if (!parsed.success) {
		throw invalidResponse();
	}
	return parsed.output;
}

/**
 * Redeems a guest device token and returns the new local session. The token is
 * single-use; the existing device's session is unaffected.
 */
export async function redeemGuestDeviceToken(input: {
	readonly token: string;
	readonly transport: AuthTransport;
}): Promise<AuthExchangeResponse> {
	const response = await send(
		"/auth/guest-device-link",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				token: input.token,
				transport: input.transport,
			}),
		},
		input.transport === "cookie",
	);
	if (!response.ok) {
		throw await readApiError(response);
	}
	const parsed = safeParse(
		authExchangeResponseSchema,
		await readJson(response),
	);
	if (!parsed.success) {
		throw invalidResponse();
	}
	if (input.transport === "bearer" && parsed.output.token === undefined) {
		throw invalidResponse();
	}
	if (input.transport === "cookie" && parsed.output.token !== undefined) {
		throw invalidResponse();
	}
	return parsed.output;
}

/** Lists the caller's active sessions, marking the current one. */
export async function listSessions(input: {
	readonly localToken: string | null;
	readonly transport: AuthTransport;
}): Promise<AuthSessionListResponse> {
	const response = await send(
		"/auth/sessions",
		{ method: "GET", headers: withLocalAuthorization(input.localToken) },
		input.transport === "cookie",
	);
	if (!response.ok) {
		throw await readApiError(response);
	}
	const parsed = safeParse(
		authSessionListResponseSchema,
		await readJson(response),
	);
	if (!parsed.success) {
		throw invalidResponse();
	}
	return parsed.output;
}

/** Revokes one of the caller's other sessions. */
export async function revokeSession(input: {
	readonly sessionId: string;
	readonly localToken: string | null;
	readonly transport: AuthTransport;
}): Promise<void> {
	const response = await send(
		"/auth/sessions/revoke",
		{
			method: "POST",
			headers: {
				...withLocalAuthorization(input.localToken),
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ sessionId: input.sessionId }),
		},
		input.transport === "cookie",
	);
	if (!response.ok) {
		throw await readApiError(response);
	}
}

/** Revokes every active session except this device. */
export async function revokeOtherSessions(input: {
	readonly localToken: string | null;
	readonly transport: AuthTransport;
}): Promise<AuthSessionRevokeOthersResponse> {
	const response = await send(
		"/auth/sessions/revoke-others",
		{ method: "POST", headers: withLocalAuthorization(input.localToken) },
		input.transport === "cookie",
	);
	if (!response.ok) {
		throw await readApiError(response);
	}
	const parsed = safeParse(
		authSessionRevokeOthersResponseSchema,
		await readJson(response),
	);
	if (!parsed.success) {
		throw invalidResponse();
	}
	return parsed.output;
}

/** Resolves the current local session, or null when the credential is invalid. */
export async function getLocalSession(
	localToken: string | null,
	transport: AuthTransport,
): Promise<AuthSessionResponse | null> {
	const response = await send(
		"/auth/session",
		{
			method: "GET",
			headers: withLocalAuthorization(localToken),
		},
		transport === "cookie",
	);
	if (response.status === 401) {
		return null;
	}
	if (!response.ok) {
		throw await readApiError(response);
	}

	const parsed = safeParse(authSessionResponseSchema, await readJson(response));
	if (!parsed.success) {
		throw invalidResponse();
	}
	return parsed.output;
}

/**
 * Revokes the local session. Web relies on the HttpOnly cookie; native sends
 * the stored bearer token. A 401 means the credential was already invalid and
 * is treated as a successful logout.
 */
export async function logoutLocalSession(
	localToken: string | null,
	transport: AuthTransport,
): Promise<void> {
	const response = await send(
		"/auth/logout",
		{ method: "POST", headers: withLocalAuthorization(localToken) },
		transport === "cookie",
	);
	if (response.status === 401 || response.ok) {
		return;
	}
	throw await readApiError(response);
}

export interface AuthorizedFetchInput {
	/** Must be a path on the configured API origin, for example `/trips`. */
	readonly path: string;
	readonly init?: RequestInit;
	readonly transport: AuthTransport;
	readonly getLocalToken: () => Promise<string | null>;
	/**
	 * Re-exchanges a fresh Supabase token for a new local session and returns
	 * the new native token (or null on web, where the cookie is updated).
	 */
	readonly refreshLocalSession: () => Promise<string | null>;
}

/**
 * Requests a domain endpoint with the local session only. A 401 triggers one
 * local-session refresh and retry, which covers idle/absolute expiry and
 * server-side revocation. Callers cannot supply a Supabase token: any
 * `Authorization` header they pass is discarded before the local credential is
 * attached.
 */
export async function fetchWithLocalSession(
	input: AuthorizedFetchInput,
): Promise<Response> {
	assertApiPath(input.path);

	const firstToken = await input.getLocalToken();
	let response = await sendAuthorized(input, firstToken);
	if (response.status !== 401) {
		return response;
	}

	// Do not retry more than once: a second 401 means the new local session was
	// rejected too, which the caller should surface.
	const refreshedToken = await input.refreshLocalSession();
	response = await sendAuthorized(input, refreshedToken);
	return response;
}

async function sendAuthorized(
	input: AuthorizedFetchInput,
	localToken: string | null,
): Promise<Response> {
	const headers = new Headers(input.init?.headers);
	// Defense in depth: an `Authorization` value here would otherwise be copied
	// from a caller and could be a Supabase JWT. Domain endpoints accept only
	// the local session.
	headers.delete("Authorization");
	headers.delete("Cookie");

	if (input.transport === "bearer" && localToken !== null) {
		headers.set("Authorization", `Bearer ${localToken}`);
	}
	if (!headers.has("Accept")) {
		headers.set("Accept", "application/json");
	}

	return send(
		input.path,
		{ ...input.init, headers },
		input.transport === "cookie",
	);
}

function withLocalAuthorization(
	localToken: string | null,
): Record<string, string> {
	const headers: Record<string, string> = { Accept: "application/json" };
	if (localToken !== null) {
		headers.Authorization = `Bearer ${localToken}`;
	}
	return headers;
}

async function send(
	path: string,
	init: RequestInit,
	includeCookies: boolean,
): Promise<Response> {
	assertApiPath(path);
	const apiUrl = getAuthConfig().apiUrl;

	try {
		return await fetch(`${apiUrl}${path}`, {
			...init,
			credentials: includeCookies ? "include" : "omit",
		});
	} catch (error) {
		throw new ApiClientError("network", {
			message: "Network request failed",
			userMessage:
				"Cannot reach the FairShare API. Check your connection and try again.",
			cause: error,
		});
	}
}

function assertApiPath(path: string): void {
	// Absolute URLs could leak the local credential to another origin.
	if (!path.startsWith("/") || path.startsWith("//")) {
		throw new Error("API path must be relative to the configured API origin");
	}
}

async function readApiError(response: Response): Promise<ApiClientError> {
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// Use the status and headers below.
	}

	const parsed = safeParse(apiErrorSchema, body);
	const error: ApiErrorBody["error"] | null = parsed.success
		? parsed.output.error
		: null;
	const retryAfterHeader = Number.parseInt(
		response.headers.get("Retry-After") ?? "",
		10,
	);

	return new ApiClientError("http", {
		message: error?.message ?? `API request failed with ${response.status}`,
		userMessage: error?.message ?? "The request was rejected.",
		status: response.status,
		code: error?.code,
		retryAfterSeconds:
			error?.retryAfterSeconds ??
			(Number.isInteger(retryAfterHeader) && retryAfterHeader > 0
				? retryAfterHeader
				: undefined),
	});
}

async function readJson(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		throw invalidResponse();
	}
}

function invalidResponse(): ApiClientError {
	return new ApiClientError("invalid_response", {
		message: "API response did not match the shared auth contract",
		userMessage: "The API returned an unexpected response.",
	});
}
