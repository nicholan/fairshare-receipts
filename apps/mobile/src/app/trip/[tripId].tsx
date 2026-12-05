import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
	Pressable,
	RefreshControl,
	ScrollView,
	StyleSheet,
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

export default function TripDetailScreen() {
	const params = useLocalSearchParams<{ tripId?: string | string[] }>();
	const tripId = typeof params.tripId === "string" ? params.tripId : null;
	const { status } = useAuth();
	const trpc = useTRPC();
	const router = useRouter();
	const theme = useTheme();

	const sessionReady = status === "guest" || status === "account";
	const tripQuery = useQuery({
		...trpc.trip.get.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null,
	});

	const trip = tripQuery.data;
	const queryError =
		tripQuery.error === null ? null : describeDomainError(tripQuery.error);

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					refreshControl={
						<RefreshControl
							enabled={sessionReady}
							refreshing={tripQuery.isRefetching}
							onRefresh={() => {
								void tripQuery.refetch();
							}}
						/>
					}
				>
					<View style={styles.header}>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Go back"
							onPress={() => router.back()}
							style={({ pressed }) => pressed && styles.pressed}
						>
							<ThemedText type="link" themeColor="textSecondary">
								Back
							</ThemedText>
						</Pressable>
						<ThemedText type="subtitle">{trip?.name ?? "Trip"}</ThemedText>
						{trip === undefined ? null : (
							<ThemedText type="small" themeColor="textSecondary">
								{trip.currency} · created {trip.createdAt.slice(0, 10)}
							</ThemedText>
						)}
					</View>

					{status === "loading" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Restoring your session…</ThemedText>
						</ThemedView>
					) : null}

					{status === "signed_out" || status === "error" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">
								Sign in to open this trip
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

					{tripId === null ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								This trip link is invalid.
							</ThemedText>
							<AuthButton
								label="Back to trips"
								onPress={() => router.replace("/trips")}
								variant="secondary"
							/>
						</ThemedView>
					) : null}

					{tripQuery.isPending && sessionReady && tripId !== null ? (
						<ThemedText type="small" themeColor="textSecondary">
							Loading trip…
						</ThemedText>
					) : null}

					{queryError === null ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								{queryError}
							</ThemedText>
							<AuthButton
								label="Try again"
								onPress={() => {
									void tripQuery.refetch();
								}}
								variant="secondary"
							/>
						</ThemedView>
					)}

					{trip === undefined ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Members</ThemedText>
							<View style={styles.memberList}>
								{trip.members.map((member) => (
									<View key={member.memberId} style={styles.memberRow}>
										<ThemedText type="small">
											{member.displayName}
											{member.memberId === trip.viewerMemberId ? " (you)" : ""}
										</ThemedText>
										{member.isHost ? (
											<ThemedText
												type="smallBold"
												style={{ color: theme.accent }}
											>
												Host
											</ThemedText>
										) : null}
									</View>
								))}
							</View>
						</ThemedView>
					)}
				</ScrollView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: { flex: 1, width: "100%", alignItems: "center" },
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
	memberList: { gap: Spacing.two },
	memberRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
