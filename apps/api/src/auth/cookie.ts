import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import type { AppContext } from "../types";

/**
 * `__Host-` requires Secure, Path=/, and no Domain. That is exactly the
 * same-site web cookie posture in ADR-0007; cross-site hosting is unsupported.
 */
export const SESSION_COOKIE_NAME = "__Host-fairshare_session";

export function readSessionCookie(c: AppContext): string | null {
	return getCookie(c, SESSION_COOKIE_NAME) ?? null;
}

export function writeSessionCookie(
	c: AppContext,
	token: string,
	maxAgeSeconds: number,
): void {
	setCookie(c, SESSION_COOKIE_NAME, token, {
		httpOnly: true,
		secure: true,
		sameSite: "Lax",
		path: "/",
		maxAge: maxAgeSeconds,
	});
}

export function clearSessionCookie(c: AppContext): void {
	deleteCookie(c, SESSION_COOKIE_NAME, { path: "/", secure: true });
}
