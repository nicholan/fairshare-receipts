import { useMutation, useQueryClient } from "@tanstack/react-query";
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

const MEMBER_INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export default function JoinTripScreen() {
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const [code, setCode] = useState("");
	const [memberInviteCode, setMemberInviteCode] = useState("");
	const [displayName, setDisplayName] = useState("");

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
	const hasMemberInvite = MEMBER_INVITE_CODE_PATTERN.test(
		memberInviteCode.trim(),
	);
	const codeConflict = hasJoinCode && memberInviteCode.trim().length > 0;
	const canSubmit =
		trimmedName.length > 0 &&
		hasJoinCode !== hasMemberInvite &&
		!codeConflict &&
		!joinTrip.isPending;
	const actionError =
		joinTrip.error === null ? null : describeJoinError(joinTrip.error);

	function submit(): void {
		if (!canSubmit) {
			return;
		}
		if (hasJoinCode) {
			joinTrip.mutate({ code, displayName: trimmedName });
			return;
		}
		joinTrip.mutate({
			memberInviteCode: memberInviteCode.trim(),
			displayName: trimmedName,
		});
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
								Use the six-character join code, or a member invite code if the
								host invited you as a specific person.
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
							<ThemedView type="backgroundElement" style={styles.card}>
								<View style={styles.field}>
									<ThemedText type="smallBold">Join code</ThemedText>
									<TextInput
										accessibilityLabel="Join code"
										autoCapitalize="characters"
										autoCorrect={false}
										maxLength={6}
										onChangeText={(value) =>
											setCode(normalizeJoinCodeDraft(value))
										}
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
										The code is six characters and excludes 0, O, 1, and I.
									</ThemedText>
								</View>

								<View style={styles.field}>
									<ThemedText type="smallBold">Member invite code</ThemedText>
									<TextInput
										accessibilityLabel="Member invite code"
										autoCapitalize="none"
										autoCorrect={false}
										maxLength={43}
										onChangeText={setMemberInviteCode}
										placeholder="Optional, from the host"
										placeholderTextColor={theme.textSecondary}
										returnKeyType="next"
										style={[
											styles.input,
											{
												backgroundColor: theme.background,
												color: theme.text,
												borderColor: theme.backgroundSelected,
											},
										]}
										value={memberInviteCode}
									/>
									<ThemedText type="small" themeColor="textSecondary">
										A single-use code that links you to a member the host
										created. Use one code at a time.
									</ThemedText>
								</View>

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
										onSubmitEditing={submit}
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

								{actionError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{actionError}
									</ThemedText>
								)}

								<AuthButton
									label="Join trip"
									onPress={submit}
									busy={joinTrip.isPending}
									disabled={!canSubmit}
								/>
							</ThemedView>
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
	field: { gap: Spacing.one },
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
