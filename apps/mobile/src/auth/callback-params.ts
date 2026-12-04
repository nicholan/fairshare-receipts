/**
 * Pure callback-parameter planning for the `/auth/callback` route.
 *
 * Only the PKCE authorization-code flow is accepted. Supabase `token_hash`
 * links are not PKCE-bound: anyone holding a valid hash could make a victim's
 * client verify it and sign in as the link's owner. That is a login-CSRF and
 * guest-membership-transfer vector, so those links are rejected instead of
 * being verified automatically. See ADR-0008 Phase 3 notes.
 */
export interface AuthCallbackParams {
	readonly code?: string;
	readonly tokenHash?: string;
	readonly error?: string;
	readonly errorCode?: string;
}

export type AuthCallbackPlan =
	| { readonly kind: "pkce"; readonly code: string }
	| { readonly kind: "error"; readonly message: string };

const TOKEN_HASH_REJECTED_MESSAGE =
	"This sign-in link uses an unsupported verification format. Request a new sign-in link.";

export function planAuthCallback(params: AuthCallbackParams): AuthCallbackPlan {
	const errorCode =
		normalizeCallbackParam(params.errorCode) ??
		normalizeCallbackParam(params.error);
	if (errorCode !== undefined) {
		return { kind: "error", message: describeCallbackError(errorCode) };
	}

	// Reject `token_hash` even when a code is present. Accepting either would
	// keep the unbound verification path alive by accident.
	if (normalizeCallbackParam(params.tokenHash) !== undefined) {
		return { kind: "error", message: TOKEN_HASH_REJECTED_MESSAGE };
	}

	const code = normalizeCallbackParam(params.code);
	if (code === undefined) {
		return {
			kind: "error",
			message:
				"This sign-in link is missing its verification code. Start again.",
		};
	}
	return { kind: "pkce", code };
}

export function normalizeCallbackParam(
	value: string | readonly string[] | undefined,
): string | undefined {
	const first = Array.isArray(value) ? value[0] : value;
	if (typeof first !== "string") {
		return undefined;
	}
	const trimmed = first.trim();
	return trimmed === "" ? undefined : trimmed;
}

export function describeCallbackError(code: string): string {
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
