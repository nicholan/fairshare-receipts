import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/auth/auth-context";
import { describeAuthError } from "@/auth/errors";
import { AuthButton } from "@/components/auth-button";
import { CaptchaControl } from "@/components/captcha-control";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme";

type BusyAction = "guest" | "sign-out" | null;

export default function HomeScreen() {
	const {
		status,
		principal,
		merge,
		email,
		error,
		captchaSiteKey,
		continueAsGuest,
		signOut,
		retry,
	} = useAuth();
	const router = useRouter();

	const [busy, setBusy] = useState<BusyAction>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [captchaToken, setCaptchaToken] = useState<string | null>(null);
	const [captchaResetKey, setCaptchaResetKey] = useState(0);
	const [confirmGuestSignOut, setConfirmGuestSignOut] = useState(false);

	function resetCaptcha(): void {
		setCaptchaToken(null);
		setCaptchaResetKey((value) => value + 1);
	}

	async function startGuestSession(): Promise<void> {
		if (busy !== null) {
			return;
		}
		if (captchaSiteKey !== null && captchaToken === null) {
			setActionError("Complete the human verification first.");
			return;
		}
		setBusy("guest");
		setActionError(null);
		try {
			await continueAsGuest(captchaToken ?? undefined);
			setConfirmGuestSignOut(false);
		} catch (guestError) {
			setActionError(describeAuthError(guestError));
		} finally {
			setBusy(null);
			resetCaptcha();
		}
	}

	async function endSession(): Promise<void> {
		if (busy !== null) {
			return;
		}
		setBusy("sign-out");
		setActionError(null);
		try {
			await signOut();
			setConfirmGuestSignOut(false);
		} catch (signOutError) {
			setActionError(describeAuthError(signOutError));
		} finally {
			setBusy(null);
		}
	}

	const isGuest = status === "guest" && principal?.kind === "guest";

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					showsVerticalScrollIndicator={false}
				>
					<View style={styles.header}>
						<ThemedText type="title" style={styles.title}>
							FairShare{"\n"}Receipts
						</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Split receipts with your group. Start as a guest; add an account
							later if you want your trips on another device.
						</ThemedText>
					</View>

					{status === "loading" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Restoring your session…</ThemedText>
						</ThemedView>
					) : null}

					{status === "error" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Session unavailable</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								{error ?? "Check the app configuration and try again."}
							</ThemedText>
							<AuthButton
								label="Try again"
								onPress={retry}
								variant="secondary"
							/>
						</ThemedView>
					) : null}

					{status === "signed_out" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Start without an account</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Guest trips stay on this device. Add an email or social login
								later to keep them if you switch devices.
							</ThemedText>
							{captchaSiteKey !== null ? (
								<CaptchaControl
									siteKey={captchaSiteKey}
									resetKey={captchaResetKey}
									disabled={busy !== null}
									onToken={setCaptchaToken}
								/>
							) : null}
							<AuthButton
								label="Continue as guest"
								onPress={() => {
									void startGuestSession();
								}}
								busy={busy === "guest"}
								disabled={busy !== null}
							/>
							<AuthButton
								label="Sign in or create an account"
								onPress={() => router.push("/auth/sign-in")}
								variant="secondary"
								disabled={busy !== null}
							/>
							{actionError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{actionError}
								</ThemedText>
							)}
						</ThemedView>
					) : null}

					{status === "guest" || status === "account" ? (
						<>
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									{isGuest ? "Guest session" : "Signed in"}
								</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									{isGuest
										? "Your trips belong to this device until you add an account."
										: email === null
											? "This device has a local account session."
											: `Signed in as ${email}.`}
								</ThemedText>

								{isGuest ? (
									<AuthButton
										label="Save my trips with an account"
										onPress={() => router.push("/auth/sign-in")}
										variant="secondary"
										disabled={busy !== null}
									/>
								) : null}

								{confirmGuestSignOut ? (
									<View style={styles.confirm}>
										<ThemedText type="small" themeColor="textSecondary">
											Signing out of a guest session loses access to its trips.
											Add an account first if you want to keep them.
										</ThemedText>
										<AuthButton
											label="Sign out and lose guest access"
											onPress={() => {
												void endSession();
											}}
											variant="danger"
											busy={busy === "sign-out"}
											disabled={busy !== null}
										/>
										<AuthButton
											label="Cancel"
											onPress={() => setConfirmGuestSignOut(false)}
											variant="secondary"
											disabled={busy !== null}
										/>
									</View>
								) : (
									<AuthButton
										label="Sign out"
										onPress={() => {
											if (isGuest) {
												setConfirmGuestSignOut(true);
											} else {
												void endSession();
											}
										}}
										variant="secondary"
										busy={busy === "sign-out"}
										disabled={busy !== null}
									/>
								)}
							</ThemedView>

							{merge !== null && merge.conflictMemberIds.length > 0 ? (
								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="smallBold">
										Some trips were not merged
									</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										This account already belonged to{" "}
										{merge.conflictMemberIds.length} of the guest trips.
										Automatic conflict resolution is not built yet; the account
										keeps its existing membership in those trips.
									</ThemedText>
								</ThemedView>
							) : null}
						</>
					) : null}

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Trips are ready</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Create a trip from the Trips tab. Receipts, claims, and balances
							are the next slice.
						</ThemedText>
						<AuthButton
							label="View trips"
							onPress={() => router.push("/trips")}
						/>
					</ThemedView>
				</ScrollView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
	},
	safeArea: {
		flex: 1,
		width: "100%",
		alignItems: "center",
	},
	scrollView: {
		flex: 1,
		width: "100%",
	},
	scrollContent: {
		width: "100%",
		maxWidth: MaxContentWidth,
		alignSelf: "center",
		paddingHorizontal: Spacing.four,
		paddingTop: Spacing.six,
		paddingBottom: BottomTabInset + Spacing.four,
		gap: Spacing.three,
	},
	header: {
		gap: Spacing.two,
		marginBottom: Spacing.two,
	},
	title: {
		fontSize: 42,
		lineHeight: 46,
	},
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	confirm: {
		gap: Spacing.two,
	},
	errorText: {
		color: "#C3392C",
	},
});
