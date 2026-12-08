/**
 * Routes that a signed-out visitor may open: home plus the auth callbacks.
 * Everything else requires a guest or account session.
 */
const PUBLIC_PATHS = new Set([
	"/",
	"/auth/sign-in",
	"/auth/callback",
	"/auth/captcha",
	"/auth/link-device",
]);

export function isPublicAuthPath(pathname: string): boolean {
	return PUBLIC_PATHS.has(pathname);
}
