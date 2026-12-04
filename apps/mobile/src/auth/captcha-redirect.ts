/**
 * The native CAPTCHA page is a public web page. It may only return to the
 * FairShare app's CAPTCHA route: the app scheme in development/standalone
 * builds, or the Expo Go `exp(s)://.../--/auth/captcha` form. Restricting the
 * protocol alone is not enough; another app can register the generic `mobile`
 * scheme.
 */
const ALLOWED_PROTOCOLS = new Set(["mobile:", "exp:", "exps:"]);

export function isAllowedCaptchaRedirect(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
		return false;
	}
	if (url.protocol === "mobile:") {
		return url.hostname === "auth" && url.pathname === "/captcha";
	}
	// Expo Go app paths are encoded after `/--/`; a custom dev-server host is
	// expected, but the route suffix is fixed.
	return url.pathname.endsWith("/--/auth/captcha");
}
