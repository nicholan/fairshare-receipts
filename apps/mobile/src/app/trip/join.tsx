import { MEMBER_INVITE_CODE_REGEX } from "@fairshare/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

import { useAuth } from "@/auth/auth-context";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { isCompleteJoinCode, normalizeJoinCodeDraft } from "@/trips/join-code";
import { describeJoinError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

type JoinSection = "code" | "invite" | null;

export default function JoinTripScreen() {
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const [code, setCode] = useState("");
	const [memberInviteCode, setMemberInviteCode] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [openSection, setOpenSection] = useState<JoinSection>("code");
	const [selectedPlaceholderId, setSelectedPlaceholderId] = useState<
		string | null
	>(null);
	const sessionReady = status === "guest" || status === "account";
	const previewQuery = useQuery({
		...trpc.trip.getJoinPreview.queryOptions({ code }),
		enabled: sessionReady && isCompleteJoinCode(code),
	});
	const placeholders = previewQuery.data?.placeholders ?? [];
	const selectedPlaceholder = placeholders.find(
		(member) => member.memberId === selectedPlaceholderId,
	);

	const joinTrip = useMutation({
		...trpc.trip.join.mutationOptions(),
		onSuccess: (trip) => {
			queryClient.setQueryData(
				trpc.trip.get.queryKey({ tripId: trip.id }),
				trip,
			);
			void queryClient.invalidateQueries({
				queryKey: trpc.trip.list.queryKey(),
			});
			router.replace({
				pathname: "/trip/[tripId]",
				params: { tripId: trip.id },
			});
		},
	});

	const trimmedName = displayName.trim();
	const hasJoinCode = isCompleteJoinCode(code);
	const normalizedInviteCode = memberInviteCode.trim();
	const hasMemberInvite = MEMBER_INVITE_CODE_REGEX.test(normalizedInviteCode);
	const canSubmitCode =
		hasJoinCode && trimmedName.length > 0 && !joinTrip.isPending;
	const canSubmitInvite = hasMemberInvite && !joinTrip.isPending;
	const actionError =
		joinTrip.error === null ? null : describeJoinError(joinTrip.error);

	function submitCode(): void {
		if (!canSubmitCode) {
			return;
		}
		joinTrip.mutate({
			code,
			displayName: trimmedName,
			...(selectedPlaceholder === undefined
				? {}
				: { linkMemberId: selectedPlaceholder.memberId }),
		});
	}

	function submitInvite(): void {
		if (!canSubmitInvite) {
			return;
		}
		joinTrip.mutate({ memberInviteCode: normalizedInviteCode });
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
							<ThemedText type="subtitle">Join a trip</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Choose the general trip join code, or the personal invite the
								host shared with you.
							</ThemedText>
						</View>

						{status === "loading" ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									Restoring your session…
								</ThemedText>
							</ThemedView>
						) : null}

						{status === "signed_out" || status === "error" ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Sign in to join a trip</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									Start a guest session from Home, or sign in with an account.
								</ThemedText>
								<AuthButton
									label="Go to Home"
									onPress={() => router.replace("/")}
									variant="secondary"
								/>
							</ThemedView>
						) : null}

						{status === "guest" || status === "account" ? (
							<>
								<ThemedView type="backgroundElement" style={styles.card}>
									<Pressable
										accessibilityRole="button"
										accessibilityState={{ expanded: openSection === "code" }}
										onPress={() =>
											setOpenSection(openSection === "code" ? null : "code")
										}
										style={({ pressed }) => pressed && styles.pressed}
									>
										<View style={styles.sectionHeader}>
											<View style={styles.sectionTitle}>
												<ThemedText type="smallBold">Trip join code</ThemedText>
												<ThemedText type="small" themeColor="textSecondary">
													Six characters from the host
												</ThemedText>
											</View>
											<ThemedText type="link" themeColor="textSecondary">
												{openSection === "code" ? "Hide" : "Show"}
											</ThemedText>
										</View>
									</Pressable>

									{openSection === "code" ? (
										<View style={styles.sectionBody}>
											<View style={styles.field}>
												<ThemedText type="smallBold">Join code</ThemedText>
												<TextInput
													accessibilityLabel="Join code"
													autoCapitalize="characters"
													autoCorrect={false}
													maxLength={6}
													onChangeText={(value) => {
														setCode(normalizeJoinCodeDraft(value));
														setSelectedPlaceholderId(null);
													}}
													placeholder="ABCD23"
													placeholderTextColor={theme.textSecondary}
													returnKeyType="next"
													style={[
														styles.codeInput,
														{
															backgroundColor: theme.background,
															color: theme.text,
															borderColor: theme.backgroundSelected,
														},
													]}
													value={code}
												/>
												<ThemedText type="small" themeColor="textSecondary">
													Six characters; excludes 0, O, 1, and I.
												</ThemedText>
											</View>

											{isCompleteJoinCode(code) ? (
												<View style={styles.field}>
													<ThemedText type="smallBold">
														Are you one of these offline members?
													</ThemedText>
													{previewQuery.isPending ? (
														<ThemedText type="small" themeColor="textSecondary">
															Looking up offline members…
														</ThemedText>
													) : null}
													{previewQuery.isError ? (
														<ThemedText type="small" themeColor="textSecondary">
															Offline members could not be loaded. You can still
															join as a new member.
														</ThemedText>
													) : null}
													{placeholders.length === 0 &&
													previewQuery.isSuccess ? (
														<ThemedText type="small" themeColor="textSecondary">
															No offline members are waiting to be claimed.
														</ThemedText>
													) : null}
													{placeholders.length === 0
														? null
														: placeholders.map((member) => {
																const selected =
																	member.memberId === selectedPlaceholderId;
																return (
																	<Pressable
																		key={member.memberId}
																		accessibilityRole="button"
																		accessibilityState={{ selected }}
																		onPress={() => {
																			setSelectedPlaceholderId(member.memberId);
																			if (displayName.trim().length === 0) {
																				setDisplayName(member.displayName);
																			}
																		}}
																		style={[
																			styles.placeholderChoice,
																			{
																				backgroundColor: selected
																					? theme.backgroundSelected
																					: theme.background,
																				borderColor: selected
																					? theme.accent
																					: theme.backgroundSelected,
																			},
																		]}
																	>
																		<ThemedText
																			type="small"
																			style={
																				selected
																					? { color: theme.accent }
																					: undefined
																			}
																		>
																			{member.displayName}
																		</ThemedText>
																	</Pressable>
																);
															})}
													{placeholders.length > 0 ? (
														<Pressable
															accessibilityRole="button"
															onPress={() => setSelectedPlaceholderId(null)}
															style={({ pressed }) => pressed && styles.pressed}
														>
															<ThemedText
																type="link"
																themeColor="textSecondary"
															>
																No, join as a new member
															</ThemedText>
														</Pressable>
													) : null}
												</View>
											) : null}

											<View style={styles.field}>
												<ThemedText type="smallBold">Your name</ThemedText>
												<TextInput
													accessibilityLabel="Your display name"
													autoCapitalize="words"
													autoCorrect={false}
													maxLength={40}
													onChangeText={setDisplayName}
													placeholder="Bo"
													placeholderTextColor={theme.textSecondary}
													returnKeyType="done"
													onSubmitEditing={submitCode}
													style={[
														styles.input,
														{
															backgroundColor: theme.background,
															color: theme.text,
															borderColor: theme.backgroundSelected,
														},
													]}
													value={displayName}
												/>
											</View>

											{selectedPlaceholder === undefined ? null : (
												<ThemedText type="small" themeColor="textSecondary">
													You are asking the host to link this join to{" "}
													{selectedPlaceholder.displayName}. The host must
													approve. Until then you join as a new member; the
													offline member’s history stays unchanged.
												</ThemedText>
											)}

											<AuthButton
												label={
													selectedPlaceholder === undefined
														? "Join trip"
														: `Request to claim ${selectedPlaceholder.displayName}`
												}
												onPress={submitCode}
												busy={joinTrip.isPending}
												disabled={!canSubmitCode}
											/>
										</View>
									) : null}
								</ThemedView>

								<ThemedView type="backgroundElement" style={styles.card}>
									<Pressable
										accessibilityRole="button"
										accessibilityState={{
											expanded: openSection === "invite",
										}}
										onPress={() =>
											setOpenSection(openSection === "invite" ? null : "invite")
										}
										style={({ pressed }) => pressed && styles.pressed}
									>
										<View style={styles.sectionHeader}>
											<View style={styles.sectionTitle}>
												<ThemedText type="smallBold">
													Personal invite
												</ThemedText>
												<ThemedText type="small" themeColor="textSecondary">
													If the host added you by name
												</ThemedText>
											</View>
											<ThemedText type="link" themeColor="textSecondary">
												{openSection === "invite" ? "Hide" : "Show"}
											</ThemedText>
										</View>
									</Pressable>

									{openSection === "invite" ? (
										<View style={styles.sectionBody}>
											<View style={styles.field}>
												<ThemedText type="smallBold">
													Personal invite code
												</ThemedText>
												<TextInput
													accessibilityLabel="Personal invite code"
													autoCapitalize="characters"
													autoCorrect={false}
													maxLength={6}
													onChangeText={(value) =>
														setMemberInviteCode(value.trim().toUpperCase())
													}
													placeholder="ABCD23"
													placeholderTextColor={theme.textSecondary}
													returnKeyType="done"
													onSubmitEditing={submitInvite}
													style={[
														styles.codeInput,
														{
															backgroundColor: theme.background,
															color: theme.text,
															borderColor: theme.backgroundSelected,
														},
													]}
													value={memberInviteCode}
												/>
												<ThemedText type="small" themeColor="textSecondary">
													Six characters, single use, expires after 10 minutes.
													Your member name is already set by the host, so no
													name is needed.
												</ThemedText>
											</View>

											<AuthButton
												label="Join as invited member"
												onPress={submitInvite}
												busy={joinTrip.isPending}
												disabled={!canSubmitInvite}
											/>
										</View>
									) : null}
								</ThemedView>

								{actionError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{actionError}
									</ThemedText>
								)}
							</>
						) : null}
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
		paddingBottom: Spacing.six,
		gap: Spacing.three,
	},
	header: { gap: Spacing.two, marginBottom: Spacing.two },
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	sectionHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	sectionTitle: { flex: 1, gap: Spacing.half },
	sectionBody: { gap: Spacing.three, marginTop: Spacing.three },
	field: { gap: Spacing.one },
	placeholderChoice: {
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
	},
	input: {
		minHeight: 48,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 16,
	},
	codeInput: {
		minHeight: 56,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 24,
		fontWeight: "700",
		letterSpacing: 4,
	},
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
