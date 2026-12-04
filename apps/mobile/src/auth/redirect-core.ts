/**
 * Pure redirect construction for Supabase email/OAuth callbacks and the native
 * CAPTCHA handoff.
 *
 * `Linking.createURL` is only safe when its environment-specific output is
 * understood:
 *
 * - Web and Expo Go expose an absolute URL that the browser/deep-link router
 *   can consume.
 * - A development build has a custom scheme and may also expose the dev-server
 *   host. Feeding that host through `createURL` yields URLs such as
 *   `mobile://192.168.1.20:8081auth/callback`, which neither Supabase's
 *   allowlist nor Expo Router can use. Development builds and standalone apps
 *   therefore get an explicit, hostless `<scheme>://path` URL.
 */
export interface RedirectContext {
	readonly platform: "web" | "native";
	/** True only for Expo Go, which uses the `exp://` scheme. */
	readonly expoGo: boolean;
	/** Configured app scheme, used for development and standalone builds. */
	readonly scheme: string;
	/** Returns an absolute Expo-managed URL for the given app path. */
	readonly expoUrl: (path: string) => string;
}

export function buildAuthRedirectUrl(
	path: string,
	context: RedirectContext,
	nonce?: string,
): string {
	const normalizedPath = path.replace(/^\/+/, "");
	if (context.platform === "web" || context.expoGo) {
		const url = new URL(context.expoUrl(`/${normalizedPath}`));
		if (nonce !== undefined) {
			url.searchParams.set("nonce", nonce);
		}
		return url.toString();
	}

	const base = `${context.scheme}://${normalizedPath}`;
	return nonce === undefined
		? base
		: `${base}?nonce=${encodeURIComponent(nonce)}`;
}
