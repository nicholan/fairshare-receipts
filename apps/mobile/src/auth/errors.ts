import { AuthError } from "@supabase/supabase-js";

import { AuthConfigError } from "./config";

/**
 * A sign-in failure that is safe to show to the user. Never include a raw
 * access token, refresh token, authorization code, or provider response here.
 */
export class AuthFlowError extends Error {
	readonly userMessage: string;

	constructor(userMessage: string, options: { readonly cause?: unknown } = {}) {
		super(
			userMessage,
			options.cause === undefined ? undefined : { cause: options.cause },
		);
		this.name = "AuthFlowError";
		this.userMessage = userMessage;
	}
}

export type ApiClientErrorKind =
	| "network"
	| "http"
	| "invalid_response"
	| "local_storage";

/** A failure from the local-session API or from storing its credential. */
export class ApiClientError extends Error {
	readonly kind: ApiClientErrorKind;
	readonly status: number | null;
	readonly code: string | null;
	readonly retryAfterSeconds: number | null;
	readonly userMessage: string;

	constructor(
		kind: ApiClientErrorKind,
		options: {
			readonly message: string;
			readonly userMessage: string;
			readonly status?: number;
			readonly code?: string;
			readonly retryAfterSeconds?: number;
			readonly cause?: unknown;
		},
	) {
		super(
			options.message,
			options.cause === undefined ? undefined : { cause: options.cause },
		);
		this.name = "ApiClientError";
		this.kind = kind;
		this.status = options.status ?? null;
		this.code = options.code ?? null;
		this.retryAfterSeconds = options.retryAfterSeconds ?? null;
		this.userMessage = options.userMessage;
	}
}

export function isUnauthorizedApiError(error: unknown): boolean {
	return (
		error instanceof ApiClientError &&
		(error.status === 401 || error.code === "unauthorized")
	);
}

/**
 * Maps an expected auth failure to user-facing copy. Unknown errors get a
 * generic message so vendor or server internals are never rendered.
 */
export function describeAuthError(error: unknown): string {
	if (error instanceof AuthConfigError) {
		return error.message;
	}
	if (error instanceof AuthFlowError) {
		return error.userMessage;
	}
	if (error instanceof ApiClientError) {
		if (error.kind === "network") {
			return "Cannot reach the FairShare API. Check your connection and try again.";
		}
		if (error.kind === "local_storage") {
			return error.userMessage;
		}
		if (error.kind === "invalid_response") {
			return "The API returned an unexpected response. Update the app and try again.";
		}
		switch (error.code) {
			case "rate_limited": {
				const seconds = error.retryAfterSeconds;
				return seconds === null
					? "Too many attempts. Wait a moment and try again."
					: `Too many attempts. Try again in ${seconds} seconds.`;
			}
			case "unauthorized":
				return "Your session has expired. Please sign in again.";
			case "forbidden":
				return "This account is no longer available.";
			case "origin_not_allowed":
				return "This request was blocked because the app origin is not allowed. Check the API's WEB_ORIGIN configuration.";
			case "payload_too_large":
			case "unsupported_media_type":
				return "The authentication request was rejected. Update the app and try again.";
			case "bad_request":
				return "The sign-in details were rejected. Start again.";
			default:
				return "Something went wrong. Please try again.";
		}
	}
	if (error instanceof AuthError) {
		return describeSupabaseAuthError(error);
	}
	return "Something went wrong. Please try again.";
}

function describeSupabaseAuthError(error: AuthError): string {
	switch (error.code) {
		case "captcha_failed":
			return "Complete the human verification and try again.";
		case "over_request_rate_limit":
		case "over_email_send_rate_limit":
		case "over_sms_send_rate_limit":
			return "Too many attempts. Wait a moment and try again.";
		case "email_address_invalid":
		case "email_address_not_authorized":
			return "Enter a valid email address.";
		case "provider_disabled":
			return "This sign-in provider is not available yet.";
		case "signup_disabled":
			return "New sign-ins are disabled right now.";
		case "session_not_found":
		case "refresh_token_not_found":
		case "invalid_token":
		case "invalid_jwt":
		case "flow_state_not_found":
		case "flow_state_expired":
		case "bad_code_verifier":
			return "Your sign-in link is invalid or expired. Start again.";
		case "user_banned":
			return "This account is unavailable.";
		case "email_not_confirmed":
			return "Confirm your email before signing in.";
		case "validation_failed":
			return "Check the sign-in details and try again.";
		default:
			return "Sign-in failed. Please try again.";
	}
}
