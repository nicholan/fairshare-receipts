/**
 * Public client configuration for Supabase and the local-session API.
 *
 * Everything read here is an `EXPO_PUBLIC_` value and is therefore embedded in
 * the shipped app bundle. Only publishable identifiers belong in this file:
 * Supabase secret keys, the Turnstile secret, and OAuth client secrets stay in
 * Supabase / the API Worker. Never add a secret to a mobile env var.
 */
export interface AuthConfig {
	/** Base URL of the Hono API, without a trailing slash. */
	readonly apiUrl: string;
	/** Supabase project origin, without a trailing slash. */
	readonly supabaseUrl: string;
	/** Publishable (or legacy anon) key. Public by design. */
	readonly supabasePublishableKey: string;
	/** Public Turnstile site key; null while CAPTCHA is disabled. */
	readonly turnstileSiteKey: string | null;
	/** Web origin hosting `/auth/captcha`, needed by native CAPTCHA only. */
	readonly authWebUrl: string | null;
}

export class AuthConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AuthConfigError";
	}
}

let cachedConfig: AuthConfig | null = null;
let cachedError: AuthConfigError | null = null;

/**
 * Reads the client auth configuration. Throws `AuthConfigError` with a
 * user-safe message when a required value is missing or malformed; callers
 * render that message instead of letting a screen crash.
 */
export function getAuthConfig(): AuthConfig {
	if (cachedConfig !== null) {
		return cachedConfig;
	}
	if (cachedError !== null) {
		throw cachedError;
	}

	try {
		cachedConfig = readAuthConfigFromEnvironment();
		return cachedConfig;
	} catch (error) {
		cachedError =
			error instanceof AuthConfigError
				? error
				: new AuthConfigError("Authentication configuration is invalid.");
		throw cachedError;
	}
}

export function hasAuthConfig(): boolean {
	try {
		getAuthConfig();
		return true;
	} catch {
		return false;
	}
}

function readAuthConfigFromEnvironment(): AuthConfig {
	const apiUrl = normalizeHttpUrl(
		process.env.EXPO_PUBLIC_API_URL,
		"EXPO_PUBLIC_API_URL",
		false,
	);
	const supabaseUrl = normalizeHttpUrl(
		process.env.EXPO_PUBLIC_SUPABASE_URL,
		"EXPO_PUBLIC_SUPABASE_URL",
		true,
	);
	const supabasePublishableKey =
		process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
		process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
	if (
		supabasePublishableKey === undefined ||
		supabasePublishableKey.trim() === ""
	) {
		throw new AuthConfigError(
			"Authentication is not configured. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
		);
	}

	return {
		apiUrl,
		supabaseUrl,
		supabasePublishableKey: supabasePublishableKey.trim(),
		turnstileSiteKey: optionalTrimmed(
			process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY,
		),
		authWebUrl: optionalHttpUrl(
			process.env.EXPO_PUBLIC_AUTH_WEB_URL,
			"EXPO_PUBLIC_AUTH_WEB_URL",
		),
	};
}

function normalizeHttpUrl(
	value: string | undefined,
	name: string,
	requireOrigin: boolean,
): string {
	if (value === undefined || value.trim() === "") {
		throw new AuthConfigError(`Authentication is not configured. Set ${name}.`);
	}

	let url: URL;
	try {
		url = new URL(value.trim());
	} catch {
		throw new AuthConfigError(`${name} must be an absolute http(s) URL.`);
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new AuthConfigError(`${name} must be an absolute http(s) URL.`);
	}
	if (requireOrigin && url.pathname !== "/" && url.pathname !== "") {
		throw new AuthConfigError(`${name} must point to the project origin.`);
	}

	const path = url.pathname.replace(/\/+$/, "");
	return `${url.origin}${path}`;
}

function optionalHttpUrl(
	value: string | undefined,
	name: string,
): string | null {
	if (value === undefined || value.trim() === "") {
		return null;
	}
	return normalizeHttpUrl(value, name, false);
}

function optionalTrimmed(value: string | undefined): string | null {
	if (value === undefined || value.trim() === "") {
		return null;
	}
	return value.trim();
}
