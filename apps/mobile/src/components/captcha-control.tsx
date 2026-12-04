import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { getAuthConfig } from "@/auth/config";
import { AUTH_CAPTCHA_PATH, buildAuthRedirectUrl } from "@/auth/redirect";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

export interface CaptchaControlProps {
	/** Null disables the control while Supabase CAPTCHA is off. */
	readonly siteKey: string | null;
	readonly resetKey: number;
	readonly disabled?: boolean;
	readonly onToken: (token: string | null) => void;
}

type CaptchaStatus = "idle" | "verifying" | "verified" | "error";

/**
 * Native CAPTCHA uses the system browser rather than a WebView: the web app's
 * `/auth/captcha` page renders Turnstile and redirects back to the app scheme
 * with a one-time token. This keeps the web and native flows on one public
 * Turnstile site key without adding a WebView dependency.
 */
export function CaptchaControl({
	siteKey,
	resetKey,
	disabled = false,
	onToken,
}: CaptchaControlProps) {
	const [status, setStatus] = useState<CaptchaStatus>("idle");
	const [message, setMessage] = useState<string | null>(null);

	useEffect(() => {
		// `resetKey` intentionally restarts the challenge after an attempt.
		void resetKey;
		setStatus("idle");
		setMessage(null);
		onToken(null);
	}, [onToken, resetKey]);

	if (siteKey === null) {
		return null;
	}

	async function verify(): Promise<void> {
		setStatus("verifying");
		setMessage(null);
		try {
			const config = getAuthConfig();
			if (config.authWebUrl === null) {
				setStatus("error");
				setMessage(
					"Human verification needs EXPO_PUBLIC_AUTH_WEB_URL on native builds.",
				);
				return;
			}

			// Bind the browser return to this attempt. The web page appends the
			// one-time Turnstile token to this URL; the callback must carry the
			// same nonce before this control accepts it.
			const nonce = Crypto.randomUUID();
			const redirectUrl = buildAuthRedirectUrl(AUTH_CAPTCHA_PATH, nonce);
			const captchaUrl = `${config.authWebUrl}/${AUTH_CAPTCHA_PATH}?redirect=${encodeURIComponent(redirectUrl)}`;
			const result = await WebBrowser.openAuthSessionAsync(
				captchaUrl,
				redirectUrl,
			);
			if (result.type === "cancel" || result.type === "dismiss") {
				setStatus("idle");
				return;
			}
			if (result.type !== "success") {
				setStatus("error");
				setMessage("The verification browser closed early. Try again.");
				return;
			}

			const parsed = Linking.parse(result.url);
			const token = firstParam(parsed.queryParams?.token);
			const returnedNonce = firstParam(parsed.queryParams?.nonce);
			if (token === null || returnedNonce !== nonce || token.length > 4096) {
				setStatus("error");
				setMessage("Verification did not return to this attempt. Try again.");
				return;
			}
			setStatus("verified");
			onToken(token);
		} catch {
			setStatus("error");
			setMessage("Human verification failed. Try again.");
		}
	}

	return (
		<View style={styles.container}>
			<ThemedText type="small" themeColor="textSecondary">
				{status === "verified"
					? "Human verification complete."
					: "Verify you are human before continuing."}
			</ThemedText>
			<AuthButton
				label={status === "verified" ? "Verified" : "Verify you're human"}
				onPress={() => {
					void verify();
				}}
				variant="secondary"
				disabled={disabled || status === "verified"}
				busy={status === "verifying"}
			/>
			{message === null ? null : (
				<ThemedText type="small" themeColor="textSecondary">
					{message}
				</ThemedText>
			)}
		</View>
	);
}

function firstParam(
	value: string | readonly string[] | undefined,
): string | null {
	const first = Array.isArray(value) ? value[0] : value;
	if (typeof first !== "string" || first.trim() === "") {
		return null;
	}
	return first.trim();
}

const styles = StyleSheet.create({
	container: {
		gap: Spacing.two,
		alignItems: "stretch",
	},
});
