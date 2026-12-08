import {
	type AuthSessionSummary,
	formatCents,
	type GuestDeviceTokenCreateResponse,
} from "@fairshare/shared";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
	Alert,
	Pressable,
	ScrollView,
	Share,
	StyleSheet,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/auth/auth-context";
import { describeAuthError } from "@/auth/errors";
import { AuthButton } from "@/components/auth-button";
import { CaptchaControl } from "@/components/captcha-control";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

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
		createGuestDeviceToken,
		listSessions,
		revokeOtherSessions,
		revokeSession,
		signOut,
		retry,
	} = useAuth();
	const router = useRouter();
	const trpc = useTRPC();
	const historyQuery = useQuery({
		...trpc.quickSplit.list.queryOptions(),
		enabled: status === "guest" || status === "account",
	});
	const historyError =
		historyQuery.error === null
			? null
			: describeDomainError(historyQuery.error);

	const [busy, setBusy] = useState<BusyAction>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [captchaToken, setCaptchaToken] = useState<string | null>(null);
	const [captchaResetKey, setCaptchaResetKey] = useState(0);
	const [confirmGuestSignOut, setConfirmGuestSignOut] = useState(false);
	const [deviceToken, setDeviceToken] =
		useState<GuestDeviceTokenCreateResponse | null>(null);
	const [deviceTokenError, setDeviceTokenError] = useState<string | null>(null);
	const [deviceTokenBusy, setDeviceTokenBusy] = useState(false);
	const [sessions, setSessions] = useState<AuthSessionSummary[] | null>(null);
	const [sessionsError, setSessionsError] = useState<string | null>(null);
	const [sessionsBusy, setSessionsBusy] = useState(false);

	const loadSessions = useCallback(async (): Promise<void> => {
		setSessionsError(null);
		try {
			setSessions((await listSessions()).sessions);
		} catch (sessionError) {
			setSessionsError(describeAuthError(sessionError));
		}
	}, [listSessions]);

	useEffect(() => {
		if (status === "guest" || status === "account") {
			void loadSessions();
		} else {
			setSessions(null);
			setSessionsError(null);
		}
	}, [loadSessions, status]);

	function confirmRevokeSession(session: AuthSessionSummary): void {
		Alert.alert(
			"Sign out this device?",
			"That device will need to link again or sign in.",
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Sign out",
					style: "destructive",
					onPress: () => {
						setSessionsBusy(true);
						setSessionsError(null);
						void revokeSession(session.id)
							.then(async () => {
								setSessions((current) =>
									current === null
										? null
										: current.filter((entry) => entry.id !== session.id),
								);
								await loadSessions();
							})
							.catch((sessionError: unknown) =>
								setSessionsError(describeAuthError(sessionError)),
							)
							.finally(() => setSessionsBusy(false));
					},
				},
			],
		);
	}

	function confirmRevokeOthers(): void {
		Alert.alert(
			"Sign out other devices?",
			"Every other session for this guest or account will be revoked.",
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Sign out others",
					style: "destructive",
					onPress: () => {
						setSessionsBusy(true);
						setSessionsError(null);
						void revokeOtherSessions()
							.then(loadSessions)
							.catch((sessionError: unknown) =>
								setSessionsError(describeAuthError(sessionError)),
							)
							.finally(() => setSessionsBusy(false));
					},
				},
			],
		);
	}

	function formatDeviceTime(expiresAt: string): string {
		const date = new Date(expiresAt);
		if (Number.isNaN(date.getTime())) {
			return "shortly";
		}
		return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
	}

	async function createDeviceLink(): Promise<void> {
		if (deviceTokenBusy) {
			return;
		}
		setDeviceTokenBusy(true);
		setDeviceTokenError(null);
		try {
			setDeviceToken(await createGuestDeviceToken());
		} catch (tokenError) {
			setDeviceTokenError(describeAuthError(tokenError));
		} finally {
			setDeviceTokenBusy(false);
		}
	}

	async function shareDeviceLink(): Promise<void> {
		if (deviceToken === null) {
			return;
		}
		try {
			await Share.share({
				message: `Link this device to my FairShare guest account. Device link code: ${deviceToken.token}. It expires at ${formatDeviceTime(deviceToken.expiresAt)} and works once.`,
			});
		} catch {
			// Sharing can be cancelled or unsupported; the code stays visible.
		}
	}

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
							<AuthButton
								label="Have a device link code?"
								onPress={() => router.push("/auth/link-device")}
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
									<>
										<AuthButton
											label="Save my trips with an account"
											onPress={() => router.push("/auth/sign-in")}
											variant="secondary"
											disabled={busy !== null}
										/>
										<AuthButton
											label="Link another device"
											onPress={() => void createDeviceLink()}
											variant="secondary"
											busy={deviceTokenBusy}
										/>
									</>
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

							{isGuest && deviceToken !== null ? (
								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="smallBold">Device link code</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										This gives the other device full access to all trips in this
										guest account. It expires at{" "}
										{formatDeviceTime(deviceToken.expiresAt)} and works once.
									</ThemedText>
									<ThemedText
										selectable
										type="code"
										style={styles.deviceTokenCode}
									>
										{deviceToken.token}
									</ThemedText>
									<AuthButton
										label="Share device link"
										onPress={() => void shareDeviceLink()}
										variant="secondary"
									/>
								</ThemedView>
							) : null}
							{deviceTokenError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{deviceTokenError}
								</ThemedText>
							)}

							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Devices</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									Signed-in and linked devices for this{" "}
									{isGuest ? "guest" : "account"}.
								</ThemedText>
								{sessions === null ? (
									<ThemedText type="small" themeColor="textSecondary">
										Loading devices…
									</ThemedText>
								) : (
									sessions.map((session) => (
										<View key={session.id} style={styles.deviceRow}>
											<View style={styles.deviceMain}>
												<ThemedText type="smallBold">
													{session.current ? "This device" : "Other device"}
												</ThemedText>
												<ThemedText type="small" themeColor="textSecondary">
													Since {session.createdAt.slice(0, 10)} · last used{" "}
													{session.lastSeenAt.slice(0, 10)}
												</ThemedText>
											</View>
											{session.current ? null : (
												<Pressable
													accessibilityRole="button"
													disabled={sessionsBusy}
													onPress={() => confirmRevokeSession(session)}
													style={({ pressed }) => pressed && styles.pressed}
												>
													<ThemedText type="link" style={styles.errorText}>
														Sign out
													</ThemedText>
												</Pressable>
											)}
										</View>
									))
								)}
								<View style={styles.deviceActions}>
									<AuthButton
										label="Refresh devices"
										onPress={() => void loadSessions()}
										variant="secondary"
										busy={sessionsBusy}
									/>
									{sessions !== null && sessions.length > 1 ? (
										<AuthButton
											label="Sign out other devices"
											onPress={confirmRevokeOthers}
											variant="secondary"
											busy={sessionsBusy}
										/>
									) : null}
								</View>
								{sessionsError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{sessionsError}
									</ThemedText>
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

					{status === "guest" || status === "account" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Quick split history</ThemedText>
							{historyQuery.isPending ? (
								<ThemedText type="small" themeColor="textSecondary">
									Loading saved splits…
								</ThemedText>
							) : null}
							{historyError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{historyError}
								</ThemedText>
							)}
							{historyQuery.data?.splits.length === 0 ? (
								<ThemedText type="small" themeColor="textSecondary">
									No saved quick splits yet. Use the Quick receipt tab and tap
									“Save to account history.”
								</ThemedText>
							) : null}
							{historyQuery.data?.splits.map((split) => (
								<Pressable
									key={split.id}
									accessibilityRole="button"
									accessibilityLabel={`Open saved receipt ${split.title}`}
									onPress={() =>
										router.push({
											pathname: "/quick-split/[splitId]",
											params: { splitId: split.id },
										})
									}
									style={({ pressed }) => [
										styles.historyRow,
										pressed && styles.pressed,
									]}
								>
									<View style={styles.historyMain}>
										<ThemedText type="smallBold">{split.title}</ThemedText>
										<ThemedText type="small" themeColor="textSecondary">
											{split.createdAt.slice(0, 10)} · {split.participantCount}{" "}
											{split.participantCount === 1 ? "person" : "people"} ·{" "}
											{split.itemCount}{" "}
											{split.itemCount === 1 ? "item" : "items"}
										</ThemedText>
									</View>
									<View style={styles.historyAmount}>
										<ThemedText type="smallBold">
											{formatCents(split.totalCents)}
										</ThemedText>
										<ThemedText type="link" themeColor="textSecondary">
											Open
										</ThemedText>
									</View>
								</Pressable>
							))}
							{isGuest && historyQuery.data !== undefined ? (
								<ThemedText type="small" themeColor="textSecondary">
									Saved splits follow this guest session. Add an account to keep
									them when you switch devices.
								</ThemedText>
							) : null}
						</ThemedView>
					) : null}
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
	historyRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	historyMain: { flex: 1, gap: Spacing.half },
	historyAmount: { alignItems: "flex-end", gap: Spacing.half },
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	confirm: {
		gap: Spacing.two,
	},
	deviceRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	deviceMain: { flex: 1, gap: Spacing.half },
	deviceActions: { gap: Spacing.two },
	deviceTokenCode: {
		fontSize: 14,
		flexWrap: "wrap",
	},
	errorText: {
		color: "#C3392C",
	},
	pressed: { opacity: 0.7 },
});
