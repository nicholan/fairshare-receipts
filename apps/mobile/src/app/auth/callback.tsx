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
 * Landing route for magic links and OAuth redirects. The Supabase code is
 * single-use, so the auth provider deduplicates concurrent calls from this
 * route and the native browser result.
 */
export default function AuthCallbackScreen() {
	const params = useLocalSearchParams<{
		code?: string;
		token_hash?: string;
		type?: string;
		error?: string;
		error_code?: string;
	}>();
	const { completeAuthCallback } = useAuth();
	const router = useRouter();
	const [message, setMessage] = useState("Completing sign-in…");
	const [failed, setFailed] = useState(false);

	const code = normalizeParam(params.code);
	const tokenHash = normalizeParam(params.token_hash);
	const type = normalizeParam(params.type);
	const error = normalizeParam(params.error);
	const errorCode = normalizeParam(params.error_code);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				await completeAuthCallback({
					code,
					tokenHash,
					type,
					error,
					errorCode,
				});
				if (!cancelled) {
					router.replace("/");
				}
			} catch (callbackError) {
				if (!cancelled) {
					setFailed(true);
					setMessage(describeAuthError(callbackError));
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [code, completeAuthCallback, error, errorCode, router, tokenHash, type]);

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
