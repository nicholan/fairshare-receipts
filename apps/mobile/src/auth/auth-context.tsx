import {
	type AuthMergeResult,
	type AuthPrincipal,
	type AuthSession,
	magicLinkEmailSchema,
} from "@fairshare/shared";
import type { AuthError, Session, SupabaseClient } from "@supabase/supabase-js";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { safeParse } from "valibot";

import {
	exchangeSupabaseToken,
	fetchWithLocalSession,
	getLocalSession,
	logoutLocalSession,
} from "./api";
import { getAuthConfig } from "./config";
import {
	AuthFlowError,
	describeAuthError,
	isUnauthorizedApiError,
} from "./errors";
import {
	clearLocalSessionToken,
	readLocalSessionToken,
	writeLocalSessionToken,
} from "./local-session";
import { getSupabaseClient } from "./supabase";
import { authTransport, isWeb } from "./transport";

export type AuthStatus =
	| "loading"
	| "signed_out"
	| "guest"
	| "account"
	| "error";

/** `upgrade` keeps the current guest principal; `sign-in` may switch accounts. */
export type AuthIntent = "sign-in" | "upgrade";

export type OAuthProvider = "google" | "github";

export type OAuthResult = "signed_in" | "cancelled" | "redirecting";

export type MagicLinkResult = "email_sent" | "signed_in";

export interface AuthCallbackParams {
	readonly code?: string;
	readonly tokenHash?: string;
	readonly type?: string;
	readonly error?: string;
	readonly errorCode?: string;
}

export interface AuthState {
	readonly status: AuthStatus;
	readonly principal: AuthPrincipal | null;
	readonly session: AuthSession | null;
	/** Present when a guest signed in to an existing account and conflicts remain. */
	readonly merge: AuthMergeResult | null;
	/** Display/contact only; never used for authorization. */
	readonly email: string | null;
	readonly error: string | null;
}

export interface AuthContextValue extends AuthState {
	/** Public Turnstile site key, or null while CAPTCHA is disabled. */
	readonly captchaSiteKey: string | null;
	readonly continueAsGuest: (captchaToken?: string) => Promise<void>;
	readonly sendMagicLink: (input: {
		readonly email: string;
		readonly intent: AuthIntent;
		readonly captchaToken?: string;
	}) => Promise<MagicLinkResult>;
	readonly signInWithOAuth: (
		provider: OAuthProvider,
		input: { readonly intent: AuthIntent },
	) => Promise<OAuthResult>;
	readonly completeAuthCallback: (params: AuthCallbackParams) => Promise<void>;
	readonly signOut: () => Promise<void>;
	readonly retry: () => void;
	/**
	 * Requests a domain endpoint with the local session only. Never pass a
	 * Supabase token (or any Authorization header); it is discarded.
	 */
	readonly authorizedFetch: (
		path: string,
		init?: RequestInit,
	) => Promise<Response>;
}

const INITIAL_STATE: AuthState = {
	status: "loading",
	principal: null,
	session: null,
	merge: null,
	email: null,
	error: null,
};

const CALLBACK_PATH = "auth/callback";
const MAX_CAPTCHA_TOKEN_LENGTH = 4096;
const EMAIL_OTP_TYPES = [
	"signup",
	"invite",
	"magiclink",
	"recovery",
	"email_change",
	"email",
] as const;
type SupportedEmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }) {
	const [state, setState] = useState<AuthState>(INITIAL_STATE);
	const mountedRef = useRef(true);
	const didBootstrapRef = useRef(false);
	const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
	const callbackInFlightRef = useRef(new Map<string, Promise<void>>());
	const handledCallbackKeysRef = useRef(new Set<string>());

	const applySession = useCallback(
		(input: {
			readonly principal: AuthPrincipal;
			readonly session: AuthSession;
			readonly merge?: AuthMergeResult | null;
			readonly email?: string | null;
		}) => {
			if (!mountedRef.current) {
				return;
			}
			setState({
				status: input.principal.kind === "account" ? "account" : "guest",
				principal: input.principal,
				session: input.session,
				merge: input.merge ?? null,
				email: input.email ?? null,
				error: null,
			});
		},
		[],
	);

	const setSignedOut = useCallback(() => {
		if (!mountedRef.current) {
			return;
		}
		setState({
			status: "signed_out",
			principal: null,
			session: null,
			merge: null,
			email: null,
			error: null,
		});
	}, []);

	const setErrorState = useCallback((error: unknown) => {
		if (!mountedRef.current) {
			return;
		}
		setState({
			status: "error",
			principal: null,
			session: null,
			merge: null,
			email: null,
			error: describeAuthError(error),
		});
	}, []);

	/**
	 * Sends the Supabase access token to `/auth/exchange` and records the local
	 * session. On native the returned bearer token is written to SecureStore;
	 * on web the API has already set the HttpOnly cookie.
	 */
	const exchangeSession = useCallback(
		async (session: Session): Promise<string | null> => {
			const localToken = await readLocalSessionToken();
			const response = await exchangeSupabaseToken({
				accessToken: session.access_token,
				transport: authTransport,
				localToken,
			});

			if (authTransport === "bearer") {
				if (response.token === undefined) {
					throw new AuthFlowError(
						"The API did not return a local session. Please try again.",
					);
				}
				try {
					await writeLocalSessionToken(response.token);
				} catch (error) {
					// The server has already issued a session; best effort revoke it
					// rather than leaving an unusable credential alive.
					await logoutLocalSession(response.token).catch(() => undefined);
					throw error;
				}
				applySession({
					principal: response.principal,
					session: response.session,
					merge: response.merge,
					email: session.user.email ?? null,
				});
				return response.token;
			}

			applySession({
				principal: response.principal,
				session: response.session,
				merge: response.merge,
				email: session.user.email ?? null,
			});
			return null;
		},
		[applySession],
	);

	/**
	 * Exchanges the current (or a just-refreshed) Supabase session. Used when a
	 * domain request gets a 401, so an expired local session recovers without
	 * asking the user to sign in again.
	 */
	const refreshLocalSession = useCallback(async (): Promise<string | null> => {
		if (refreshInFlightRef.current !== null) {
			return refreshInFlightRef.current;
		}

		const run = (async () => {
			const supabase = getSupabaseClient();
			let session = await readSupabaseSession(supabase);
			if (session === null) {
				throw new AuthFlowError("Your sign-in expired. Please sign in again.");
			}
			if (isSupabaseSessionExpiring(session)) {
				session = (await refreshSupabaseSession(supabase)) ?? session;
			}

			try {
				return await exchangeSession(session);
			} catch (error) {
				if (!isUnauthorizedApiError(error)) {
					throw error;
				}
				const refreshed = await refreshSupabaseSession(supabase);
				if (refreshed === null) {
					throw new AuthFlowError(
						"Your sign-in expired. Please sign in again.",
						{ cause: error },
					);
				}
				return await exchangeSession(refreshed);
			}
		})();

		refreshInFlightRef.current = run;
		try {
			return await run;
		} catch (error) {
			if (error instanceof AuthFlowError) {
				await clearLocalSessionToken();
				setSignedOut();
			}
			throw error;
		} finally {
			refreshInFlightRef.current = null;
		}
	}, [exchangeSession, setSignedOut]);

	const bootstrap = useCallback(async () => {
		if (callbackInFlightRef.current.size > 0) {
			// A callback owns the next state; a concurrent bootstrap must not
			// replace it with a signed-out or loading result.
			return;
		}
		if (mountedRef.current) {
			setState({ ...INITIAL_STATE, status: "loading" });
		}

		try {
			// Fail with the readable configuration message before any request.
			getAuthConfig();

			let localToken = await readLocalSessionToken();
			if (authTransport === "cookie" || localToken !== null) {
				const local = await getLocalSession(localToken);
				if (local !== null) {
					applySession({
						principal: local.principal,
						session: local.session,
					});
					return;
				}
				if (localToken !== null) {
					await clearLocalSessionToken();
					localToken = null;
				}
			}

			const supabase = getSupabaseClient();
			const session = await readSupabaseSession(supabase);
			if (session === null) {
				// A callback route may be completing an exchange concurrently; it
				// owns the resulting state.
				if (callbackInFlightRef.current.size === 0) {
					setSignedOut();
				}
				return;
			}
			await exchangeSession(session);
		} catch (error) {
			if (callbackInFlightRef.current.size === 0) {
				setErrorState(error);
			}
		}
	}, [applySession, exchangeSession, setErrorState, setSignedOut]);

	const retry = useCallback(() => {
		void bootstrap();
	}, [bootstrap]);

	const completeAuthCallback = useCallback(
		async (params: AuthCallbackParams): Promise<void> => {
			const errorCode = params.errorCode ?? params.error;
			if (errorCode !== undefined) {
				throw new AuthFlowError(describeCallbackError(errorCode));
			}

			const code = normalizeParam(params.code);
			const tokenHash = normalizeParam(params.tokenHash);
			const otpType = parseEmailOtpType(params.type);

			if (code === undefined && (tokenHash === undefined || otpType === null)) {
				throw new AuthFlowError(
					"This sign-in link is missing its verification code. Start again.",
				);
			}

			const callbackKey = code ?? tokenHash ?? "";
			const inFlight = callbackInFlightRef.current.get(callbackKey);
			if (inFlight !== undefined) {
				return inFlight;
			}

			const run = (async () => {
				if (handledCallbackKeysRef.current.has(callbackKey)) {
					// The browser route and the native browser result can both
					// observe one callback; a code is single-use, so never exchange
					// it twice.
					return;
				}
				rememberCallbackKey(handledCallbackKeysRef.current, callbackKey);

				try {
					const supabase = getSupabaseClient();
					let session: Session | null = null;

					if (code !== undefined) {
						const { data, error } =
							await supabase.auth.exchangeCodeForSession(code);
						if (error !== null) {
							throw new AuthFlowError(
								"This sign-in link is invalid or has expired. Start again.",
								{ cause: error },
							);
						}
						session = data.session;
					} else if (tokenHash !== undefined && otpType !== null) {
						const { data, error } = await supabase.auth.verifyOtp({
							token_hash: tokenHash,
							type: otpType,
						});
						if (error !== null) {
							throw new AuthFlowError(
								"This sign-in link is invalid or has expired. Start again.",
								{ cause: error },
							);
						}
						session = data.session;
					}

					if (session === null) {
						throw new AuthFlowError(
							"The sign-in did not return a session. Start again.",
						);
					}

					// Linking an identity can make the user permanent while the
					// current access token still says `is_anonymous: true`. A refresh
					// ensures /auth/exchange sees the updated claim.
					const refreshed = await refreshSupabaseSession(supabase);
					await exchangeSession(refreshed ?? session);
				} catch (error) {
					// Allow a retry after a network/transient failure.
					handledCallbackKeysRef.current.delete(callbackKey);
					throw error;
				}
			})();

			callbackInFlightRef.current.set(callbackKey, run);
			try {
				await run;
			} finally {
				callbackInFlightRef.current.delete(callbackKey);
			}
		},
		[exchangeSession],
	);

	const completeBrowserCallback = useCallback(
		async (url: string): Promise<void> => {
			const expected = buildAuthRedirectUrl();
			if (!url.startsWith(expected)) {
				throw new AuthFlowError("The sign-in redirect was not recognized.");
			}
			const parsed = Linking.parse(url);
			const params = parsed.queryParams ?? {};
			await completeAuthCallback({
				code: normalizeParam(params.code),
				tokenHash: normalizeParam(params.token_hash),
				type: normalizeParam(params.type),
				error: normalizeParam(params.error),
				errorCode: normalizeParam(params.error_code),
			});
		},
		[completeAuthCallback],
	);

	const continueAsGuest = useCallback(
		async (captchaToken?: string): Promise<void> => {
			const config = getAuthConfig();
			const token = normalizeCaptchaToken(captchaToken);
			if (config.turnstileSiteKey !== null && token === null) {
				throw new AuthFlowError(
					"Complete the human verification before continuing.",
				);
			}

			const supabase = getSupabaseClient();
			const existing = await readSupabaseSession(supabase);
			if (existing !== null) {
				// Reuse the Supabase user instead of creating a second guest.
				await exchangeSession(existing);
				return;
			}

			const { data, error } = await supabase.auth.signInAnonymously(
				token === null ? undefined : { options: { captchaToken: token } },
			);
			if (error !== null) {
				throw new AuthFlowError(describeAuthError(error), { cause: error });
			}
			if (data.session === null) {
				throw new AuthFlowError(
					"Anonymous sign-in did not complete. Please try again.",
				);
			}
			await exchangeSession(data.session);
		},
		[exchangeSession],
	);

	const sendMagicLink = useCallback(
		async (input: {
			readonly email: string;
			readonly intent: AuthIntent;
			readonly captchaToken?: string;
		}): Promise<MagicLinkResult> => {
			const parsed = safeParse(magicLinkEmailSchema, input.email);
			if (!parsed.success) {
				throw new AuthFlowError("Enter a valid email address.");
			}

			const supabase = getSupabaseClient();
			if (input.intent === "upgrade") {
				if (state.principal?.kind !== "guest") {
					throw new AuthFlowError(
						"Only a guest session can be upgraded. Sign in instead.",
					);
				}
				const { error } = await supabase.auth.updateUser(
					{ email: parsed.output },
					{ emailRedirectTo: buildAuthRedirectUrl() },
				);
				if (error !== null) {
					throw upgradeError(error);
				}
				return "email_sent";
			}

			const config = getAuthConfig();
			const token = normalizeCaptchaToken(input.captchaToken);
			if (config.turnstileSiteKey !== null && token === null) {
				throw new AuthFlowError(
					"Complete the human verification before continuing.",
				);
			}

			const { data, error } = await supabase.auth.signInWithOtp({
				email: parsed.output,
				options: {
					emailRedirectTo: buildAuthRedirectUrl(),
					...(token === null ? {} : { captchaToken: token }),
				},
			});
			if (error !== null) {
				throw new AuthFlowError(describeAuthError(error), { cause: error });
			}
			if (data.session !== null) {
				await exchangeSession(data.session);
				return "signed_in";
			}
			return "email_sent";
		},
		[exchangeSession, state.principal?.kind],
	);

	const signInWithOAuth = useCallback(
		async (
			provider: OAuthProvider,
			input: { readonly intent: AuthIntent },
		): Promise<OAuthResult> => {
			const supabase = getSupabaseClient();
			const redirectTo = buildAuthRedirectUrl();
			const isUpgrade = input.intent === "upgrade";
			if (isUpgrade && state.principal?.kind !== "guest") {
				throw new AuthFlowError(
					"Only a guest session can be upgraded. Sign in instead.",
				);
			}

			if (isWeb) {
				const { error } = isUpgrade
					? await supabase.auth.linkIdentity({
							provider,
							options: { redirectTo },
						})
					: await supabase.auth.signInWithOAuth({
							provider,
							options: { redirectTo },
						});
				if (error !== null) {
					throw isUpgrade
						? upgradeError(error)
						: new AuthFlowError(describeAuthError(error), { cause: error });
				}
				// The browser is navigating to the provider.
				return "redirecting";
			}

			const { data, error } = isUpgrade
				? await supabase.auth.linkIdentity({
						provider,
						options: { redirectTo, skipBrowserRedirect: true },
					})
				: await supabase.auth.signInWithOAuth({
						provider,
						options: { redirectTo, skipBrowserRedirect: true },
					});
			if (error !== null) {
				throw isUpgrade
					? upgradeError(error)
					: new AuthFlowError(describeAuthError(error), { cause: error });
			}
			if (data.url === null) {
				throw new AuthFlowError(
					"The sign-in provider did not return a URL. Try again.",
				);
			}

			const result = await WebBrowser.openAuthSessionAsync(
				data.url,
				redirectTo,
			);
			if (result.type === "cancel" || result.type === "dismiss") {
				return "cancelled";
			}
			if (result.type !== "success") {
				throw new AuthFlowError(
					"The sign-in browser closed before completing. Try again.",
				);
			}
			await completeBrowserCallback(result.url);
			return "signed_in";
		},
		[completeBrowserCallback, state.principal?.kind],
	);

	const signOut = useCallback(async (): Promise<void> => {
		const localToken = await readLocalSessionToken();
		// Revoke server-side first. If this fails, keep the user signed in so
		// they can retry instead of believing a live session was ended.
		await logoutLocalSession(localToken);
		await clearLocalSessionToken();

		try {
			const supabase = getSupabaseClient();
			// Local scope clears this device; a global sign-out would revoke the
			// account's other devices too.
			await supabase.auth.signOut({ scope: "local" });
		} catch {
			// The local FairShare session is already revoked; do not keep the UI
			// signed in because Supabase cleanup failed.
		}
		setSignedOut();
	}, [setSignedOut]);

	const authorizedFetch = useCallback(
		async (path: string, init?: RequestInit): Promise<Response> => {
			return fetchWithLocalSession({
				path,
				init,
				transport: authTransport,
				getLocalToken: readLocalSessionToken,
				refreshLocalSession,
			});
		},
		[refreshLocalSession],
	);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		if (didBootstrapRef.current) {
			return;
		}
		didBootstrapRef.current = true;
		void bootstrap();
	}, [bootstrap]);

	useEffect(() => {
		let unsubscribe: (() => void) | null = null;
		try {
			const supabase = getSupabaseClient();
			const { data } = supabase.auth.onAuthStateChange((event) => {
				if (event === "SIGNED_OUT") {
					void clearLocalSessionToken().finally(() => setSignedOut());
				}
			});
			unsubscribe = () => data.subscription.unsubscribe();
		} catch {
			// `bootstrap` surfaces the configuration error.
		}
		return () => {
			unsubscribe?.();
		};
	}, [setSignedOut]);

	const captchaSiteKey = useMemo(() => {
		try {
			return getAuthConfig().turnstileSiteKey;
		} catch {
			return null;
		}
	}, []);

	const value = useMemo<AuthContextValue>(
		() => ({
			...state,
			captchaSiteKey,
			continueAsGuest,
			sendMagicLink,
			signInWithOAuth,
			completeAuthCallback,
			signOut,
			retry,
			authorizedFetch,
		}),
		[
			authorizedFetch,
			captchaSiteKey,
			completeAuthCallback,
			continueAsGuest,
			retry,
			sendMagicLink,
			signInWithOAuth,
			signOut,
			state,
		],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
	const value = useContext(AuthContext);
	if (value === null) {
		throw new Error("useAuth must be used inside AuthProvider");
	}
	return value;
}

function buildAuthRedirectUrl(): string {
	return Linking.createURL(CALLBACK_PATH);
}

async function readSupabaseSession(
	supabase: SupabaseClient,
): Promise<Session | null> {
	try {
		const { data, error } = await supabase.auth.getSession();
		if (error !== null) {
			throw error;
		}
		return data.session;
	} catch (error) {
		throw new AuthFlowError(
			"Could not restore your sign-in. Check your connection and try again.",
			{ cause: error },
		);
	}
}

async function refreshSupabaseSession(
	supabase: SupabaseClient,
): Promise<Session | null> {
	try {
		const { data, error } = await supabase.auth.refreshSession();
		if (error !== null) {
			return null;
		}
		return data.session;
	} catch {
		return null;
	}
}

function isSupabaseSessionExpiring(session: Session): boolean {
	const expiresAt = session.expires_at;
	return expiresAt !== undefined && expiresAt * 1000 <= Date.now() + 30_000;
}

function normalizeParam(
	value: string | readonly string[] | undefined,
): string | undefined {
	if (Array.isArray(value)) {
		return normalizeParam(value[0]);
	}
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

function normalizeCaptchaToken(value: string | undefined): string | null {
	const trimmed = value?.trim();
	if (trimmed === undefined || trimmed === "") {
		return null;
	}
	if (trimmed.length > MAX_CAPTCHA_TOKEN_LENGTH) {
		return null;
	}
	return trimmed;
}

function parseEmailOtpType(
	value: string | undefined,
): SupportedEmailOtpType | null {
	const normalized = normalizeParam(value);
	if (normalized === undefined) {
		return null;
	}
	for (const type of EMAIL_OTP_TYPES) {
		if (type === normalized) {
			return type;
		}
	}
	return null;
}

function rememberCallbackKey(handled: Set<string>, key: string): void {
	handled.add(key);
	if (handled.size > 20) {
		const oldest = handled.values().next();
		if (!oldest.done) {
			handled.delete(oldest.value);
		}
	}
}

function upgradeError(error: AuthError): AuthFlowError {
	const code = error.code ?? "";
	if (code === "manual_linking_disabled") {
		return new AuthFlowError(
			'Account linking is disabled on the server. Use "Sign in to an existing account" instead.',
			{ cause: error },
		);
	}
	if (
		code === "identity_already_exists" ||
		code === "email_exists" ||
		code === "user_already_exists"
	) {
		return new AuthFlowError(
			'That sign-in method already belongs to an account. Use "Sign in to an existing account" instead.',
			{ cause: error },
		);
	}
	return new AuthFlowError(describeAuthError(error), { cause: error });
}

function describeCallbackError(code: string): string {
	switch (code) {
		case "access_denied":
			return "Sign-in was cancelled.";
		case "identity_already_exists":
		case "email_exists":
		case "user_already_exists":
			return "That sign-in method already belongs to an account. Sign in to that account instead.";
		case "otp_expired":
		case "flow_state_expired":
			return "This sign-in link has expired. Start again.";
		default:
			return "Sign-in was not completed. Start again.";
	}
}
