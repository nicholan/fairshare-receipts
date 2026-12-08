import { guestDeviceTokenSchema } from "@fairshare/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
	KeyboardAvoidingView,
	Platform,
	Pressable,
	ScrollView,
	StyleSheet,
	TextInput,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as v from "valibot";

import { useAuth } from "@/auth/auth-context";
import { describeAuthError } from "@/auth/errors";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export default function LinkDeviceScreen() {
	const { redeemGuestDeviceToken } = useAuth();
	const router = useRouter();
	const theme = useTheme();
	const [token, setToken] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const normalized = token.trim();
	const valid = v.safeParse(guestDeviceTokenSchema, normalized).success;

	async function submit(): Promise<void> {
		if (!valid || busy) {
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await redeemGuestDeviceToken(normalized);
			router.replace("/");
		} catch (linkError) {
			setError(describeAuthError(linkError));
		} finally {
			setBusy(false);
		}
	}

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<KeyboardAvoidingView
					behavior={Platform.OS === "ios" ? "padding" : undefined}
					style={styles.keyboardView}
				>
					<ScrollView
						style={styles.scrollView}
						contentContainerStyle={styles.scrollContent}
						keyboardShouldPersistTaps="handled"
					>
						<View style={styles.header}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel="Close"
								onPress={() => router.back()}
								style={({ pressed }) => pressed && styles.pressed}
							>
								<ThemedText type="link" themeColor="textSecondary">
									Close
								</ThemedText>
							</Pressable>
							<ThemedText type="subtitle">Link this device</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Paste a device-link code from an existing guest device. It
								expires after 10 minutes and can be used once.
							</ThemedText>
						</View>

						<ThemedView type="backgroundElement" style={styles.card}>
							<TextInput
								accessibilityLabel="Device link code"
								autoCapitalize="none"
								autoCorrect={false}
								maxLength={43}
								multiline
								onChangeText={setToken}
								placeholder="Paste the device link code"
								placeholderTextColor={theme.textSecondary}
								returnKeyType="done"
								onSubmitEditing={() => {
									void submit();
								}}
								style={[
									styles.input,
									{
										backgroundColor: theme.background,
										color: theme.text,
										borderColor: theme.backgroundSelected,
									},
								]}
								value={token}
							/>
							{error === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{error}
								</ThemedText>
							)}
							<AuthButton
								label="Link device"
								onPress={() => void submit()}
								busy={busy}
								disabled={!valid}
							/>
						</ThemedView>
					</ScrollView>
				</KeyboardAvoidingView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: { flex: 1, width: "100%" },
	keyboardView: { flex: 1 },
	scrollView: { flex: 1, width: "100%" },
	scrollContent: {
		width: "100%",
		maxWidth: MaxContentWidth,
		alignSelf: "center",
		paddingHorizontal: Spacing.four,
		paddingTop: Spacing.five,
		gap: Spacing.three,
	},
	header: { gap: Spacing.two, marginBottom: Spacing.two },
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	input: {
		minHeight: 96,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 14,
		textAlignVertical: "top",
	},
	errorText: { color: "#C3392C" },
	pressed: { opacity: 0.7 },
});
