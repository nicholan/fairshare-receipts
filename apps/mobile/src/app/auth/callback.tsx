import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useAuth } from "@/auth/auth-context";
import { describeAuthError } from "@/auth/errors";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { MaxContentWidth, Spacing } from "@/constants/theme";

/**
 * Landing route for magic links and OAuth redirects. Only the PKCE authorization
 * code is accepted; the provider rejects Supabase `token_hash` links because
 * they are not bound to this client. The code is single-use, so the provider
 * deduplicates concurrent calls from this route and the native browser result.
 */
export default function AuthCallbackScreen() {
	const params = useLocalSearchParams<{
		code?: string;
		token_hash?: string;
		error?: string;
		error_code?: string;
	}>();
	const { completeAuthCallback, restoreLocalSession } = useAuth();
	const router = useRouter();
	const [message, setMessage] = useState("Completing sign-in…");
	const [failed, setFailed] = useState(false);

	const code = normalizeParam(params.code);
	const tokenHash = normalizeParam(params.token_hash);
	const error = normalizeParam(params.error);
	const errorCode = normalizeParam(params.error_code);
	const hasProviderError = error !== undefined || errorCode !== undefined;

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				await completeAuthCallback({
					code,
					tokenHash,
					error,
					errorCode,
				});
				if (!cancelled) {
					router.replace("/");
				}
			} catch (callbackError) {
				if (cancelled) {
					return;
				}
				// A reload or a re-opened single-use link can fail after a valid
				// local session already exists. Prefer that session to a dead-end
				// error screen, but never hide a provider/linking error: an
				// identity_already_exists or access_denied callback must be shown,
				// otherwise a failed guest upgrade looks like "nothing happened".
				if (!hasProviderError && (await restoreLocalSession())) {
					if (!cancelled) {
						router.replace("/");
					}
					return;
				}
				if (!cancelled) {
					setFailed(true);
					setMessage(describeAuthError(callbackError));
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [
		code,
		completeAuthCallback,
		error,
		errorCode,
		hasProviderError,
		restoreLocalSession,
		router,
		tokenHash,
	]);

	return (
		<ThemedView style={styles.screen}>
			<View style={styles.card}>
				<ThemedText type="subtitle">
					{failed ? "Sign-in did not complete" : "Signing you in"}
				</ThemedText>
				<ThemedText type="small" themeColor="textSecondary">
					{message}
				</ThemedText>
				{failed ? (
					<AuthButton
						label="Back to sign in"
						onPress={() => router.replace("/auth/sign-in")}
					/>
				) : null}
			</View>
		</ThemedView>
	);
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
		alignItems: "center",
		justifyContent: "center",
		padding: Spacing.four,
	},
	card: {
		width: "100%",
		maxWidth: MaxContentWidth / 2,
		gap: Spacing.three,
	},
});
