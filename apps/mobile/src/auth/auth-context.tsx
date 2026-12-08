import {
	type AuthMergeResult,
	type AuthPrincipal,
	type AuthSession,
	type AuthSessionListResponse,
	type GuestDeviceTokenCreateResponse,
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
import { AppState } from "react-native";
import { safeParse } from "valibot";

import {
	createGuestDeviceToken as createGuestDeviceTokenRequest,
	exchangeSupabaseToken,
	fetchWithLocalSession,
	getLocalSession,
	listSessions as listSessionsRequest,
	logoutLocalSession,
	redeemGuestDeviceToken as redeemGuestDeviceTokenRequest,
	revokeOtherSessions as revokeOtherSessionsRequest,
	revokeSession as revokeSessionRequest,
} from "./api";
import { type AuthCallbackParams, planAuthCallback } from "./callback-params";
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
import { AUTH_CALLBACK_PATH, buildAuthRedirectUrl } from "./redirect";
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

export type { AuthCallbackParams };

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
	/** Create a one-time token for adding another device to this guest account. */
	readonly createGuestDeviceToken: () => Promise<GuestDeviceTokenCreateResponse>;
	/** Redeem a guest device token on this device (bearer or cookie transport). */
	readonly redeemGuestDeviceToken: (token: string) => Promise<void>;
	readonly listSessions: () => Promise<AuthSessionListResponse>;
	readonly revokeSession: (sessionId: string) => Promise<void>;
	readonly revokeOtherSessions: () => Promise<number>;
	readonly retry: () => void;
	/**
	 * Restores a still-valid local session after a callback failed (for example
	 * a reload after the single-use code was already consumed). Returns true
	 * when a session was restored.
	 */
	readonly restoreLocalSession: () => Promise<boolean>;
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

const MAX_CAPTCHA_TOKEN_LENGTH = 4096;

/** Stable cache scope; a guest→account upgrade intentionally changes it. */
function principalScope(principal: AuthPrincipal | null): string | null {
	return principal === null ? null : `${principal.kind}:${principal.id}`;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
	children,
	onSessionBoundary,
}: {
	readonly children: ReactNode;
	/**
	 * Called synchronously before a principal change is committed, so the
	 * server-state cache can be cleared before the new UI can read it.
	 */
	readonly onSessionBoundary?: () => void;
}) {
	const [state, setState] = useState<AuthState>(INITIAL_STATE);
	const mountedRef = useRef(true);
	const didBootstrapRef = useRef(false);
	const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
	const callbackInFlightRef = useRef(new Map<string, Promise<void>>());
	const handledCallbackKeysRef = useRef(new Set<string>());
	const onSessionBoundaryRef = useRef(onSessionBoundary);
	const committedScopeRef = useRef<string | null>(null);
	/**
	 * Monotonic generation for auth flows that can change the local session.
	 * A bootstrap, refresh, callback, or sign-in captures the generation it
	 * started under; a stale response must not overwrite newer state or a new
	 * token written by a newer flow. This does not serialize server-side
	 * rotation, but it prevents client-state/token clobbering.
	 */
	const authEpochRef = useRef(0);

	useEffect(() => {
		onSessionBoundaryRef.current = onSessionBoundary;
	}, [onSessionBoundary]);

	const clearForPrincipal = useCallback((principal: AuthPrincipal | null) => {
		const scope = principalScope(principal);
		if (scope === committedScopeRef.current) {
			return;
		}
		committedScopeRef.current = scope;
		onSessionBoundaryRef.current?.();
	}, []);

	const beginAuthEpoch = useCallback((): number => {
		authEpochRef.current += 1;
		return authEpochRef.current;
	}, []);

	const applySession = useCallback(
		(
			input: {
				readonly principal: AuthPrincipal;
				readonly session: AuthSession;
				readonly merge?: AuthMergeResult | null;
				readonly email?: string | null;
			},
			epoch?: number,
		) => {
			if (
				!mountedRef.current ||
				(epoch !== undefined && epoch !== authEpochRef.current)
			) {
				return;
			}
			clearForPrincipal(input.principal);
			setState((previous) => {
				const samePrincipal =
					previous.principal?.id === input.principal.id &&
					previous.principal.kind === input.principal.kind;
				return {
					status: input.principal.kind === "account" ? "account" : "guest",
					principal: input.principal,
					session: input.session,
					// A later exchange has no merge result; preserve the original
					// conflict notice for the same principal instead of dropping it.
					merge: input.merge ?? (samePrincipal ? previous.merge : null),
					email: input.email ?? (samePrincipal ? previous.email : null),
					error: null,
				};
			});
		},
		[clearForPrincipal],
	);

	const setSignedOut = useCallback(() => {
		if (!mountedRef.current) {
			return;
		}
		clearForPrincipal(null);
		setState({
			status: "signed_out",
			principal: null,
			session: null,
			merge: null,
			email: null,
			error: null,
		});
	}, [clearForPrincipal]);

	const setErrorState = useCallback(
		(error: unknown) => {
			if (!mountedRef.current) {
				return;
			}
			clearForPrincipal(null);
			setState({
				status: "error",
				principal: null,
				session: null,
				merge: null,
				email: null,
				error: describeAuthError(error),
			});
		},
		[clearForPrincipal],
	);

	/**
	 * Sends the Supabase access token to `/auth/exchange` and records the local
	 * session. On native the returned bearer token is written to SecureStore;
	 * on web the API has already set the HttpOnly cookie.
	 */
	const exchangeSession = useCallback(
		async (session: Session, epoch: number): Promise<string | null> => {
			if (epoch !== authEpochRef.current) {
				return null;
			}
			const localToken = await readLocalSessionToken();
			const response = await exchangeSupabaseToken({
				accessToken: session.access_token,
				transport: authTransport,
				localToken,
			});

			if (epoch !== authEpochRef.current) {
				return null;
			}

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
					await logoutLocalSession(response.token, authTransport).catch(
						() => undefined,
					);
					throw error;
				}
				applySession(
					{
						principal: response.principal,
						session: response.session,
						merge: response.merge,
						email: session.user.email ?? null,
					},
					epoch,
				);
				return response.token;
			}

			// Cookie transport can succeed at the API while the browser drops the
			// Secure/__Host- cookie (for example a LAN-IP HTTP origin or blocked
			// third-party cookies). Confirm the cookie before showing a signed-in
			// UI, otherwise every domain request would 401 and re-exchange.
			const confirmed = await getLocalSession(null, authTransport);
			if (
				confirmed === null ||
				confirmed.principal.id !== response.principal.id ||
				confirmed.principal.kind !== response.principal.kind
			) {
				throw new AuthFlowError(
					"Your browser did not store the session cookie. Use HTTPS (or localhost) and allow cookies for this site, then try again.",
				);
			}

			applySession(
				{
					principal: confirmed.principal,
					session: confirmed.session,
					merge: response.merge,
					email: session.user.email ?? null,
				},
				epoch,
			);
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
			const epoch = beginAuthEpoch();
			const supabase = getSupabaseClient();
			let session = await readSupabaseSession(supabase);
			if (session === null) {
				throw new AuthFlowError("Your sign-in expired. Please sign in again.");
			}
			if (isSupabaseSessionExpiring(session)) {
				session = (await refreshSupabaseSession(supabase)) ?? session;
			}

			try {
				return await exchangeSession(session, epoch);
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
				return await exchangeSession(refreshed, epoch);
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
	}, [beginAuthEpoch, exchangeSession, setSignedOut]);

	const bootstrap = useCallback(async () => {
		if (callbackInFlightRef.current.size > 0) {
			// A callback owns the next state; a concurrent bootstrap must not
			// replace it with a signed-out or loading result.
			return;
		}
		const epoch = beginAuthEpoch();
		if (mountedRef.current) {
			setState({ ...INITIAL_STATE, status: "loading" });
		}

		try {
			// Fail with the readable configuration message before any request.
			getAuthConfig();

			let localToken = await readLocalSessionToken();
			if (epoch !== authEpochRef.current) {
				return;
			}
			if (authTransport === "cookie" || localToken !== null) {
				const local = await getLocalSession(localToken, authTransport);
				if (epoch !== authEpochRef.current) {
					return;
				}
				if (local !== null) {
					applySession(
						{
							principal: local.principal,
							session: local.session,
						},
						epoch,
					);
					return;
				}
				if (localToken !== null) {
					await clearLocalSessionToken();
					localToken = null;
				}
			}

			const supabase = getSupabaseClient();
			const session = await readSupabaseSession(supabase);
			if (epoch !== authEpochRef.current) {
				return;
			}
			if (session === null) {
				// A callback route may be completing an exchange concurrently; it
				// owns the resulting state.
				if (callbackInFlightRef.current.size === 0) {
					setSignedOut();
				}
				return;
			}
			await exchangeSession(session, epoch);
		} catch (error) {
			if (
				epoch === authEpochRef.current &&
				callbackInFlightRef.current.size === 0
			) {
				setErrorState(error);
			}
		}
	}, [
		applySession,
		beginAuthEpoch,
		exchangeSession,
		setErrorState,
		setSignedOut,
	]);

	const retry = useCallback(() => {
		void bootstrap();
	}, [bootstrap]);

	const completeAuthCallback = useCallback(
		async (params: AuthCallbackParams): Promise<void> => {
			const plan = planAuthCallback(params);
			if (plan.kind === "error") {
				throw new AuthFlowError(plan.message);
			}

			const code = plan.code;
			const callbackKey = code;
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
				const epoch = beginAuthEpoch();

				try {
					const supabase = getSupabaseClient();
					const { data, error } =
						await supabase.auth.exchangeCodeForSession(code);
					if (error !== null) {
						throw new AuthFlowError(
							"This sign-in link is invalid or has expired. Start again.",
							{ cause: error },
						);
					}
					if (data.session === null) {
						throw new AuthFlowError(
							"The sign-in did not return a session. Start again.",
						);
					}

					// Linking an identity can make the user permanent while the
					// current access token still says `is_anonymous: true`. A refresh
					// ensures /auth/exchange sees the updated claim.
					const refreshed = await refreshSupabaseSession(supabase);
					await exchangeSession(refreshed ?? data.session, epoch);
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
		[beginAuthEpoch, exchangeSession],
	);

	const completeBrowserCallback = useCallback(
		async (url: string): Promise<void> => {
			const expected = buildAuthRedirectUrl(AUTH_CALLBACK_PATH);
			if (!url.startsWith(expected)) {
				throw new AuthFlowError("The sign-in redirect was not recognized.");
			}
			const parsed = Linking.parse(url);
			const params = parsed.queryParams ?? {};
			await completeAuthCallback({
				code: normalizeParam(params.code),
				tokenHash: normalizeParam(params.token_hash),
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

			const epoch = authEpochRef.current;
			const supabase = getSupabaseClient();
			const existing = await readSupabaseSession(supabase);
			if (existing !== null) {
				// Reuse the Supabase user instead of creating a second guest.
				await exchangeSession(existing, epoch);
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
			await exchangeSession(data.session, epoch);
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
					{ emailRedirectTo: buildAuthRedirectUrl(AUTH_CALLBACK_PATH) },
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
					emailRedirectTo: buildAuthRedirectUrl(AUTH_CALLBACK_PATH),
					...(token === null ? {} : { captchaToken: token }),
				},
			});
			if (error !== null) {
				throw new AuthFlowError(describeAuthError(error), { cause: error });
			}
			if (data.session !== null) {
				await exchangeSession(data.session, authEpochRef.current);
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
			const redirectTo = buildAuthRedirectUrl(AUTH_CALLBACK_PATH);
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

	const restoreLocalSession = useCallback(async (): Promise<boolean> => {
		try {
			const localToken = await readLocalSessionToken();
			if (authTransport !== "cookie" && localToken === null) {
				return false;
			}
			const local = await getLocalSession(localToken, authTransport);
			if (local === null) {
				return false;
			}
			const epoch = beginAuthEpoch();
			applySession(
				{
					principal: local.principal,
					session: local.session,
				},
				epoch,
			);
			return true;
		} catch {
			return false;
		}
	}, [applySession, beginAuthEpoch]);

	const createGuestDeviceToken = useCallback(async () => {
		if (state.principal?.kind !== "guest") {
			throw new AuthFlowError(
				"Only guest accounts can create a device-link code.",
			);
		}
		const localToken = await readLocalSessionToken();
		return createGuestDeviceTokenRequest({
			localToken,
			transport: authTransport,
		});
	}, [state.principal]);

	const redeemGuestDeviceToken = useCallback(
		async (token: string): Promise<void> => {
			const epoch = beginAuthEpoch();
			const response = await redeemGuestDeviceTokenRequest({
				token,
				transport: authTransport,
			});
			if (epoch !== authEpochRef.current) {
				return;
			}

			if (authTransport === "bearer") {
				if (response.token === undefined) {
					throw new AuthFlowError(
						"The API did not return a local session. Please try again.",
					);
				}
				await writeLocalSessionToken(response.token);
				applySession(
					{
						principal: response.principal,
						session: response.session,
						merge: null,
						email: null,
					},
					epoch,
				);
				return;
			}

			const confirmed = await getLocalSession(null, authTransport);
			if (
				confirmed === null ||
				confirmed.principal.id !== response.principal.id ||
				confirmed.principal.kind !== response.principal.kind
			) {
				throw new AuthFlowError(
					"Your browser did not store the session cookie. Use HTTPS (or localhost) and allow cookies for this site, then try again.",
				);
			}
			applySession(
				{
					principal: confirmed.principal,
					session: confirmed.session,
					merge: null,
					email: null,
				},
				epoch,
			);
		},
		[applySession, beginAuthEpoch],
	);

	const listSessions = useCallback(async () => {
		const localToken = await readLocalSessionToken();
		return listSessionsRequest({ localToken, transport: authTransport });
	}, []);

	const revokeSession = useCallback(async (sessionId: string) => {
		const localToken = await readLocalSessionToken();
		await revokeSessionRequest({
			sessionId,
			localToken,
			transport: authTransport,
		});
	}, []);

	const revokeOtherSessions = useCallback(async () => {
		const localToken = await readLocalSessionToken();
		const result = await revokeOtherSessionsRequest({
			localToken,
			transport: authTransport,
		});
		return result.revokedCount;
	}, []);

	const signOut = useCallback(async (): Promise<void> => {
		// Invalidate any in-flight exchange or bootstrap before revoking.
		beginAuthEpoch();
		const localToken = await readLocalSessionToken();
		// Revoke server-side first. If this fails, keep the user signed in so
		// they can retry instead of believing a live session was ended.
		await logoutLocalSession(localToken, authTransport);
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
	}, [beginAuthEpoch, setSignedOut]);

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

	// Re-check the local session when the app returns to the foreground. This
	// makes a remote session revocation visible without waiting for the next
	// domain request, and still allows a normal Supabase refresh when the local
	// session expired.
	useEffect(() => {
		if (state.status !== "guest" && state.status !== "account") {
			return;
		}
		const subscription = AppState.addEventListener("change", (next) => {
			if (next !== "active") {
				return;
			}
			void (async () => {
				const localToken = await readLocalSessionToken();
				const local = await getLocalSession(localToken, authTransport);
				if (local !== null) {
					applySession(
						{
							principal: local.principal,
							session: local.session,
						},
						authEpochRef.current,
					);
					return;
				}
				await refreshLocalSession();
			})().catch(() => undefined);
		});
		return () => subscription.remove();
	}, [applySession, refreshLocalSession, state.status]);

	// Deliberately no Supabase SIGNED_OUT -> local-session listener. The D1
	// session is authoritative and outlives Supabase token refreshes; only the
	// explicit signOut() flow revokes it. Supabase session loss is recovered on
	// the next 401 by re-exchanging a fresh Supabase session, or ends naturally
	// when the local session expires.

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
			createGuestDeviceToken,
			redeemGuestDeviceToken,
			listSessions,
			revokeSession,
			revokeOtherSessions,
			retry,
			restoreLocalSession,
			authorizedFetch,
		}),
		[
			authorizedFetch,
			captchaSiteKey,
			completeAuthCallback,
			continueAsGuest,
			restoreLocalSession,
			retry,
			sendMagicLink,
			signInWithOAuth,
			signOut,
			createGuestDeviceToken,
			redeemGuestDeviceToken,
			listSessions,
			revokeSession,
			revokeOtherSessions,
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
