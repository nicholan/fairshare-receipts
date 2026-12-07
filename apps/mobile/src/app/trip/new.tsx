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
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

export default function NewTripScreen() {
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const [name, setName] = useState("");
	const [hostName, setHostName] = useState("");

	const createTrip = useMutation({
		...trpc.trip.create.mutationOptions(),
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

	const trimmedName = name.trim();
	const trimmedHostName = hostName.trim();
	const canSubmit =
		trimmedName.length > 0 &&
		trimmedHostName.length > 0 &&
		!createTrip.isPending;

	function submit(): void {
		if (!canSubmit) {
			return;
		}
		createTrip.mutate({
			name: trimmedName,
			currency: "EUR",
			hostName: trimmedHostName,
		});
	}

	const actionError =
		createTrip.error === null ? null : describeDomainError(createTrip.error);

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
							<ThemedText type="subtitle">New trip</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Name the trip and yourself. You’ll be the host; people can be
								added in a later update.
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
								<ThemedText type="smallBold">
									Sign in to create a trip
								</ThemedText>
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
									<ThemedText type="smallBold">Trip name</ThemedText>
									<TextInput
										accessibilityLabel="Trip name"
										autoCapitalize="sentences"
										autoCorrect
										maxLength={80}
										onChangeText={setName}
										placeholder="Lisbon weekend"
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
										value={name}
									/>
								</View>

								<View style={styles.field}>
									<ThemedText type="smallBold">Your name</ThemedText>
									<TextInput
										accessibilityLabel="Your display name"
										autoCapitalize="words"
										autoCorrect={false}
										maxLength={40}
										onChangeText={setHostName}
										placeholder="Ana"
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
										value={hostName}
									/>
									<ThemedText type="small" themeColor="textSecondary">
										This is only a display name. Your session principal is the
										host.
									</ThemedText>
								</View>

								<View style={styles.field}>
									<ThemedText type="smallBold">Currency</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										EUR (fixed for now)
									</ThemedText>
								</View>

								{actionError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{actionError}
									</ThemedText>
								)}

								<AuthButton
									label="Create trip"
									onPress={submit}
									busy={createTrip.isPending}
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
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
