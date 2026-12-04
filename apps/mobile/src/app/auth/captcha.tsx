import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";

import { getAuthConfig } from "@/auth/config";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { MaxContentWidth, Spacing } from "@/constants/theme";

const ALLOWED_REDIRECT_PROTOCOLS = new Set(["mobile:", "exp:"]);

/**
 * Web-only CAPTCHA handoff for the native app. Native opens this page in the
 * system browser; after Turnstile verifies the user, the page redirects to the
 * app scheme with the one-time token. The token is not an auth credential, and
 * the redirect is restricted to app schemes to avoid an open redirect.
 */
export default function CaptchaScreen() {
	const params = useLocalSearchParams<{ redirect?: string }>();
	const [message, setMessage] = useState<string | null>(null);
	const router = useRouter();
	const redirect = normalizeParam(params.redirect);
	const siteKey = useMemo(() => {
		try {
			return getAuthConfig().turnstileSiteKey;
		} catch {
			return null;
		}
	}, []);

	const target =
		redirect !== undefined && isAllowedRedirect(redirect) ? redirect : null;

	const onToken = useCallback(
		(token: string | null) => {
			if (token === null || target === null) {
				return;
			}
			if (Platform.OS !== "web") {
				setMessage("Open this page in a web browser to verify.");
				return;
			}
			try {
				const url = new URL(target);
				url.searchParams.set("token", token);
				window.location.assign(url.toString());
			} catch {
				setMessage("Could not return to the app. Use the app to try again.");
			}
		},
		[target],
	);

	if (Platform.OS !== "web") {
		return (
			<ThemedView style={styles.screen}>
				<View style={styles.card}>
					<ThemedText type="subtitle">Human verification</ThemedText>
					<ThemedText type="small" themeColor="textSecondary">
						This page is used by the FairShare mobile app in a web browser.
					</ThemedText>
					<ThemedText type="linkPrimary" onPress={() => router.back()}>
						Go back
					</ThemedText>
				</View>
			</ThemedView>
		);
	}

	if (target === null) {
		return (
			<ThemedView style={styles.screen}>
				<View style={styles.card}>
					<ThemedText type="subtitle">Human verification</ThemedText>
					<ThemedText type="small" themeColor="textSecondary">
						This verification link is invalid. Return to the app and try again.
					</ThemedText>
				</View>
			</ThemedView>
		);
	}

	return (
		<ThemedView style={styles.screen}>
			<ScrollView contentContainerStyle={styles.scrollContent}>
				<View style={styles.card}>
					<ThemedText type="subtitle">Verify you are human</ThemedText>
					<ThemedText type="small" themeColor="textSecondary">
						Complete the check below, then return to the FairShare app.
					</ThemedText>
					{siteKey === null ? (
						<ThemedText type="small" themeColor="textSecondary">
							Human verification is not configured. Set
							EXPO_PUBLIC_TURNSTILE_SITE_KEY.
						</ThemedText>
					) : (
						<View style={styles.widget}>
							<TurnstileWidget
								siteKey={siteKey}
								resetKey={0}
								onToken={onToken}
								onError={setMessage}
							/>
						</View>
					)}
					{message === null ? null : (
						<ThemedText type="small" themeColor="textSecondary">
							{message}
						</ThemedText>
					)}
				</View>
			</ScrollView>
		</ThemedView>
	);
}

function isAllowedRedirect(value: string): boolean {
	try {
		const url = new URL(value);
		return ALLOWED_REDIRECT_PROTOCOLS.has(url.protocol);
	} catch {
		return false;
	}
}

function normalizeParam(
	value: string | readonly string[] | undefined,
): string | undefined {
	const first = Array.isArray(value) ? value[0] : value;
	if (typeof first !== "string" || first.trim() === "") {
		return undefined;
	}
	return first.trim();
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
	},
	scrollContent: {
		flexGrow: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: Spacing.four,
	},
	card: {
		width: "100%",
		maxWidth: MaxContentWidth / 2,
		gap: Spacing.three,
		padding: Spacing.four,
		backgroundColor: "transparent",
	},
	widget: {
		alignSelf: "stretch",
		minHeight: 65,
	},
});
