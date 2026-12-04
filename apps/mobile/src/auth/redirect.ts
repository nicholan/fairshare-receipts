import Constants, { AppOwnership } from "expo-constants";
import * as Linking from "expo-linking";
import { Platform } from "react-native";

import { buildAuthRedirectUrl as buildFromContext } from "./redirect-core";

const FALLBACK_SCHEME = "mobile";

export const AUTH_CALLBACK_PATH = "auth/callback";
export const AUTH_CAPTCHA_PATH = "auth/captcha";

/**
 * Builds the redirect URL to hand to Supabase (or to the native CAPTCHA page).
 *
 * Expo Go must use its `exp://` URL. Web and every native build get a stable,
 * hostless URL so the Supabase redirect allowlist and Expo Router agree on the
 * exact value. The optional nonce binds a native CAPTCHA return to this
 * specific attempt.
 */
export function buildAuthRedirectUrl(path: string, nonce?: string): string {
	return buildFromContext(
		path,
		{
			platform: Platform.OS === "web" ? "web" : "native",
			expoGo: Constants.appOwnership === AppOwnership.Expo,
			scheme: configuredScheme(),
			expoUrl: (expoPath) => Linking.createURL(expoPath),
		},
		nonce,
	);
}

function configuredScheme(): string {
	const scheme = Constants.expoConfig?.scheme;
	if (typeof scheme === "string" && scheme.trim() !== "") {
		return scheme.trim();
	}
	if (Array.isArray(scheme)) {
		const first = scheme.find(
			(value): value is string =>
				typeof value === "string" && value.trim() !== "",
		);
		if (first !== undefined) {
			return first.trim();
		}
	}
	return FALLBACK_SCHEME;
}
