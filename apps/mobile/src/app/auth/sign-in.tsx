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
import {
	type AuthIntent,
	type OAuthProvider,
	useAuth,
} from "@/auth/auth-context";
import { describeAuthError } from "@/auth/errors";
import { AuthButton } from "@/components/auth-button";
import { CaptchaControl } from "@/components/captcha-control";

import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export default function SignInScreen() {
	const {
		status,
		principal,
		error: authError,
		captchaSiteKey,
		sendMagicLink,
		signInWithOAuth,
	} = useAuth();
	const router = useRouter();
	const theme = useTheme();

	const [intent, setIntent] = useState<AuthIntent>(
		status === "guest" ? "upgrade" : "sign-in",
	);
	const [email, setEmail] = useState("");
	const [busy, setBusy] = useState<"magic" | OAuthProvider | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [captchaToken, setCaptchaToken] = useState<string | null>(null);
	const [captchaResetKey, setCaptchaResetKey] = useState(0);

	const isGuest = status === "guest" && principal?.kind === "guest";
	const activeIntent: AuthIntent = isGuest ? intent : "sign-in";
	const isUpgrade = activeIntent === "upgrade";

	function resetCaptcha(): void {
		setCaptchaToken(null);
		setCaptchaResetKey((value) => value + 1);
	}

	function close(): void {
		if (router.canGoBack()) {
			router.back();
		} else {
			router.replace("/");
		}
	}

	async function submitMagicLink(): Promise<void> {
		if (busy !== null) {
			return;
		}
		if (status === "account") {
			setActionError("You are already signed in.");
			return;
		}
		if (!isUpgrade && captchaSiteKey !== null && captchaToken === null) {
			setActionError("Complete the human verification first.");
			return;
		}

		setBusy("magic");
		setActionError(null);
		setMessage(null);
		try {
			const result = await sendMagicLink({
				email,
				intent: activeIntent,
				captchaToken: isUpgrade ? undefined : (captchaToken ?? undefined),
			});
			if (result === "signed_in") {
				router.replace("/");
				return;
			}
			setMessage(
				isUpgrade
					? "Check your inbox to confirm the new email. Your guest trips stay attached."
					: "Check your inbox for a one-time sign-in link.",
			);
		} catch (submitError) {
			setActionError(describeAuthError(submitError));
		} finally {
			setBusy(null);
			resetCaptcha();
		}
	}

	async function startOAuth(provider: OAuthProvider): Promise<void> {
		if (busy !== null) {
			return;
		}
		setBusy(provider);
		setActionError(null);
		setMessage(null);
		try {
			const result = await signInWithOAuth(provider, {
				intent: activeIntent,
			});
			if (result === "signed_in") {
				router.replace("/");
				return;
			}
			if (result === "cancelled") {
				setMessage("Sign-in was cancelled.");
			}
		} catch (oauthError) {
			setActionError(describeAuthError(oauthError));
		} finally {
			setBusy(null);
		}
	}

	return (
		<ThemedView style={styles.screen}>
			<SafeAreaView style={styles.flex}>
				<KeyboardAvoidingView
					behavior={Platform.OS === "ios" ? "padding" : undefined}
					style={styles.flex}
				>
					<ScrollView
						contentContainerStyle={styles.scrollContent}
						keyboardShouldPersistTaps="handled"
					>
						<View style={styles.card}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel="Close sign-in"
								onPress={close}
								style={styles.closeButton}
							>
								<ThemedText type="link">Close</ThemedText>
							</Pressable>

							<ThemedText type="subtitle">
								{isUpgrade ? "Keep your guest trips" : "Sign in"}
							</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								{isUpgrade
									? "Add an email or a social login to turn this guest session into an account."
									: "Use a one-time email link, Google, or GitHub. There is no password."}
							</ThemedText>

							{isGuest ? (
								<View style={styles.toggleRow}>
									<Pressable
										accessibilityRole="button"
										accessibilityState={{ selected: intent === "upgrade" }}
										onPress={() => setIntent("upgrade")}
									>
										<ThemedView
											type={
												intent === "upgrade"
													? "backgroundSelected"
													: "backgroundElement"
											}
											style={styles.toggleChip}
										>
											<ThemedText type="smallBold">Keep guest trips</ThemedText>
										</ThemedView>
									</Pressable>
									<Pressable
										accessibilityRole="button"
										accessibilityState={{ selected: intent === "sign-in" }}
										onPress={() => setIntent("sign-in")}
									>
										<ThemedView
											type={
												intent === "sign-in"
													? "backgroundSelected"
													: "backgroundElement"
											}
											style={styles.toggleChip}
										>
											<ThemedText type="smallBold">Existing account</ThemedText>
										</ThemedView>
									</Pressable>
								</View>
							) : null}

							{isGuest && intent === "sign-in" ? (
								<ThemedText type="small" themeColor="textSecondary">
									Trips from this device are merged into the account where it
									has no membership yet.
								</ThemedText>
							) : null}

							{status === "error" && authError !== null ? (
								<ThemedText type="small" themeColor="textSecondary">
									{authError}
								</ThemedText>
							) : null}

							{status === "account" ? (
								<ThemedText type="small" themeColor="textSecondary">
									You are already signed in. Sign out from the home screen to
									use a different account.
								</ThemedText>
							) : null}

							<View style={styles.form}>
								<TextInput
									accessibilityLabel="Email address"
									autoCapitalize="none"
									autoComplete="email"
									autoCorrect={false}
									editable={busy === null}
									inputMode="email"
									keyboardType="email-address"
									onChangeText={setEmail}
									onSubmitEditing={() => {
										void submitMagicLink();
									}}
									placeholder="you@example.com"
									placeholderTextColor={theme.textSecondary}
									style={[
										styles.input,
										{
											backgroundColor: theme.backgroundElement,
											borderColor: theme.backgroundSelected,
											color: theme.text,
										},
									]}
									value={email}
								/>

								{!isUpgrade && captchaSiteKey !== null ? (
									<CaptchaControl
										siteKey={captchaSiteKey}
										resetKey={captchaResetKey}
										disabled={busy !== null}
										onToken={setCaptchaToken}
									/>
								) : null}

								<AuthButton
									label={
										isUpgrade
											? "Email me a confirmation link"
											: "Email me a sign-in link"
									}
									onPress={() => {
										void submitMagicLink();
									}}
									busy={busy === "magic"}
									disabled={busy !== null || status === "account"}
								/>
							</View>

							<View style={styles.divider}>
								<View
									style={[
										styles.dividerLine,
										{ backgroundColor: theme.backgroundSelected },
									]}
								/>
								<ThemedText type="small" themeColor="textSecondary">
									or
								</ThemedText>
								<View
									style={[
										styles.dividerLine,
										{ backgroundColor: theme.backgroundSelected },
									]}
								/>
							</View>

							<View style={styles.providers}>
								<AuthButton
									label={isUpgrade ? "Link Google" : "Continue with Google"}
									onPress={() => {
										void startOAuth("google");
									}}
									variant="secondary"
									busy={busy === "google"}
									disabled={busy !== null || status === "account"}
								/>
								<AuthButton
									label={isUpgrade ? "Link GitHub" : "Continue with GitHub"}
									onPress={() => {
										void startOAuth("github");
									}}
									variant="secondary"
									busy={busy === "github"}
									disabled={busy !== null || status === "account"}
								/>
							</View>

							{message === null ? null : (
								<ThemedText type="small" themeColor="textSecondary">
									{message}
								</ThemedText>
							)}
							{actionError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{actionError}
								</ThemedText>
							)}

							<ThemedText type="small" themeColor="textSecondary">
								{isUpgrade
									? "The confirmation link is single-use. Your current guest session keeps working until it is confirmed."
									: "Sign-in links are single-use. If you sign in from a guest session, trips are merged where the account has no membership yet."}
							</ThemedText>
						</View>
					</ScrollView>
				</KeyboardAvoidingView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
	},
	flex: {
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
	},
	closeButton: {
		alignSelf: "flex-end",
		paddingVertical: Spacing.one,
	},
	toggleRow: {
		flexDirection: "row",
		gap: Spacing.two,
	},
	toggleChip: {
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		borderRadius: Spacing.five,
	},
	form: {
		gap: Spacing.three,
	},
	input: {
		minHeight: 48,
		borderWidth: 1,
		borderRadius: Spacing.three,
		paddingHorizontal: Spacing.three,
		fontSize: 16,
	},
	divider: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	dividerLine: {
		flex: 1,
		height: StyleSheet.hairlineWidth * 2,
	},
	providers: {
		gap: Spacing.two,
	},
	errorText: {
		color: "#C3392C",
	},
});
