import type { TripSummary } from "@fairshare/shared";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import {
	FlatList,
	Pressable,
	RefreshControl,
	StyleSheet,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/auth/auth-context";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function TripCard({
	trip,
	onPress,
}: {
	readonly trip: TripSummary;
	readonly onPress: () => void;
}) {
	const theme = useTheme();
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`Open ${trip.name}`}
			onPress={onPress}
			style={({ pressed }) => pressed && styles.pressed}
		>
			<ThemedView type="backgroundElement" style={styles.card}>
				<View style={styles.cardHeader}>
					<ThemedText type="smallBold" style={styles.cardTitle}>
						{trip.name}
					</ThemedText>
					{trip.membership.isHost ? (
						<ThemedText type="smallBold" style={{ color: theme.accent }}>
							Host
						</ThemedText>
					) : null}
				</View>
				<ThemedText type="small" themeColor="textSecondary">
					{trip.currency} · created {trip.createdAt.slice(0, 10)}
				</ThemedText>
			</ThemedView>
		</Pressable>
	);
}

export default function TripsScreen() {
	const { status, error: authError, retry } = useAuth();
	const trpc = useTRPC();
	const router = useRouter();
	const enabled = status === "guest" || status === "account";
	const tripsQuery = useQuery({
		...trpc.trip.list.queryOptions(),
		enabled,
	});

	if (status === "loading") {
		return (
			<ThemedView style={styles.container}>
				<SafeAreaView style={styles.safeArea}>
					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Restoring your session…</ThemedText>
					</ThemedView>
				</SafeAreaView>
			</ThemedView>
		);
	}

	if (status === "error") {
		return (
			<ThemedView style={styles.container}>
				<SafeAreaView style={styles.safeArea}>
					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Session unavailable</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							{authError ?? "Check the app configuration and try again."}
						</ThemedText>
						<AuthButton label="Try again" onPress={retry} variant="secondary" />
					</ThemedView>
				</SafeAreaView>
			</ThemedView>
		);
	}

	if (status === "signed_out") {
		return (
			<ThemedView style={styles.container}>
				<SafeAreaView style={styles.safeArea}>
					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Sign in to see your trips</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Start a guest session from Home, or sign in to keep your trips on
							another device.
						</ThemedText>
						<AuthButton
							label="Go to Home"
							onPress={() => router.push("/")}
							variant="secondary"
						/>
						<AuthButton
							label="Sign in or create an account"
							onPress={() => router.push("/auth/sign-in")}
						/>
					</ThemedView>
				</SafeAreaView>
			</ThemedView>
		);
	}

	const trips = tripsQuery.data?.trips ?? [];
	const queryError =
		tripsQuery.error === null ? null : describeDomainError(tripsQuery.error);

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<FlatList
					data={trips}
					keyExtractor={(trip) => trip.id}
					style={styles.list}
					contentContainerStyle={styles.listContent}
					refreshControl={
						<RefreshControl
							refreshing={tripsQuery.isRefetching}
							onRefresh={() => {
								void tripsQuery.refetch();
							}}
						/>
					}
					ListHeaderComponent={
						<View style={styles.header}>
							<View style={styles.titleRow}>
								<ThemedText type="subtitle">Trips</ThemedText>
								<View style={styles.actionRow}>
									<AuthButton
										label="Join"
										onPress={() => router.push("/trip/join")}
										variant="secondary"
									/>
									<AuthButton
										label="New"
										onPress={() => router.push("/trip/new")}
									/>
								</View>
							</View>
							<ThemedText type="small" themeColor="textSecondary">
								Everyone you split receipts with, grouped by trip.
							</ThemedText>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel="Open quick split"
								onPress={() => router.push("/quick-split")}
								style={({ pressed }) => pressed && styles.pressed}
							>
								<ThemedView type="backgroundElement" style={styles.card}>
									<View style={styles.cardHeader}>
										<ThemedText type="smallBold">Quick split</ThemedText>
										<ThemedText type="linkPrimary">Open</ThemedText>
									</View>
									<ThemedText type="small" themeColor="textSecondary">
										Split one receipt without creating a trip.
									</ThemedText>
								</ThemedView>
							</Pressable>
							{queryError === null ? null : (
								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="small" style={styles.errorText}>
										{queryError}
									</ThemedText>
									<AuthButton
										label="Try again"
										onPress={() => {
											void tripsQuery.refetch();
										}}
										variant="secondary"
									/>
								</ThemedView>
							)}
							{tripsQuery.isPending && queryError === null ? (
								<ThemedText type="small" themeColor="textSecondary">
									Loading trips…
								</ThemedText>
							) : null}
						</View>
					}
					ListEmptyComponent={
						tripsQuery.isPending || queryError !== null ? undefined : (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">No trips yet</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									Create a trip to start splitting receipts with your group.
								</ThemedText>
								<AuthButton
									label="Create your first trip"
									onPress={() => router.push("/trip/new")}
								/>
							</ThemedView>
						)
					}
					renderItem={({ item }) => (
						<TripCard
							trip={item}
							onPress={() =>
								router.push({
									pathname: "/trip/[tripId]",
									params: { tripId: item.id },
								})
							}
						/>
					)}
				/>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: {
		flex: 1,
		width: "100%",
		alignItems: "center",
	},
	list: { flex: 1, width: "100%" },
	listContent: {
		width: "100%",
		maxWidth: MaxContentWidth,
		alignSelf: "center",
		paddingHorizontal: Spacing.four,
		paddingTop: Spacing.six,
		paddingBottom: BottomTabInset + Spacing.four,
		gap: Spacing.three,
	},
	header: { gap: Spacing.two, marginBottom: Spacing.two },
	titleRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	actionRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	card: {
		gap: Spacing.two,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	cardHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	cardTitle: { flexShrink: 1, fontSize: 18, lineHeight: 24 },
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
