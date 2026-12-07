import { formatCents, type TripBalance, toCents } from "@fairshare/shared";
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
import { TripTabBar } from "@/components/trip-tab-bar";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function paramValue(value: string | string[] | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function memberName(
	balance: TripBalance,
	memberId: string,
	viewerMemberId: string | null,
): string {
	if (viewerMemberId !== null && memberId === viewerMemberId) {
		return "You";
	}
	return (
		balance.members.find((member) => member.memberId === memberId)
			?.displayName ?? "Unknown member"
	);
}

export default function BalanceScreen() {
	const params = useLocalSearchParams<{ tripId?: string | string[] }>();
	const tripId = paramValue(params.tripId);
	const { status } = useAuth();
	const trpc = useTRPC();
	const router = useRouter();
	const theme = useTheme();
	const sessionReady = status === "guest" || status === "account";

	const balanceQuery = useQuery({
		...trpc.balance.getTrip.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null,
	});
	const tripQuery = useQuery({
		...trpc.trip.get.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null,
	});
	const balance = balanceQuery.data;
	const viewerMemberId = tripQuery.data?.viewerMemberId ?? null;
	const queryError =
		balanceQuery.error === null
			? null
			: describeDomainError(balanceQuery.error);

	function refresh(): void {
		void balanceQuery.refetch();
		void tripQuery.refetch();
	}

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView edges={["top", "left", "right"]} style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					refreshControl={
						<RefreshControl
							enabled={sessionReady}
							refreshing={balanceQuery.isRefetching}
							onRefresh={refresh}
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
						<ThemedText type="subtitle">Balances</ThemedText>
						{tripQuery.data === undefined ? null : (
							<ThemedText type="small" themeColor="textSecondary">
								{tripQuery.data.name} · {tripQuery.data.currency}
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
								Sign in to see trip balances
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
								This balance link is invalid.
							</ThemedText>
						</ThemedView>
					) : null}

					{balanceQuery.isPending && sessionReady && tripId !== null ? (
						<ThemedText type="small" themeColor="textSecondary">
							Loading balances…
						</ThemedText>
					) : null}

					{queryError === null ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								{queryError}
							</ThemedText>
							<AuthButton
								label="Try again"
								onPress={refresh}
								variant="secondary"
							/>
						</ThemedView>
					)}

					{balance === undefined ? null : (
						<>
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Summary</ThemedText>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Confirmed receipts
									</ThemedText>
									<ThemedText type="small">
										{balance.confirmedReceiptCount}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Paid
									</ThemedText>
									<ThemedText type="small">
										{formatCents(balance.totalPaidCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Owed by members
									</ThemedText>
									<ThemedText type="small">
										{formatCents(balance.totalOwedCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Unclaimed
									</ThemedText>
									<ThemedText
										type="small"
										style={
											balance.unclaimedCents === 0
												? undefined
												: { color: theme.accent }
										}
									>
										{formatCents(balance.unclaimedCents)}
									</ThemedText>
								</View>
								{balance.unclaimedCents === 0 ? null : (
									<ThemedText type="small" themeColor="textSecondary">
										Unclaimed items and their share of extras are not assigned
										to anyone yet.
									</ThemedText>
								)}
								{balance.settlementsRecorded ? (
									<ThemedText type="small" style={styles.errorText}>
										A settlement is recorded. These figures still reflect
										confirmed receipts only; settlement editing is not built
										yet.
									</ThemedText>
								) : null}
							</ThemedView>

							{balance.confirmedReceiptCount === 0 ? (
								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="smallBold">
										No confirmed receipts yet
									</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										Confirm a receipt in this trip to calculate who owes whom.
									</ThemedText>
								</ThemedView>
							) : (
								<>
									<ThemedView type="backgroundElement" style={styles.card}>
										<ThemedText type="smallBold">Who owes whom</ThemedText>
										{balance.transfers.length === 0 ? (
											<ThemedText type="small" themeColor="textSecondary">
												Everyone is settled up.
											</ThemedText>
										) : (
											balance.transfers.map((transfer) => {
												const from = memberName(
													balance,
													transfer.fromMemberId,
													viewerMemberId,
												);
												const to = memberName(
													balance,
													transfer.toMemberId,
													viewerMemberId,
												);
												const sentence =
													from === "You"
														? `You pay ${to}`
														: to === "You"
															? `${from} pays you`
															: `${from} pays ${to}`;
												return (
													<View
														key={`${transfer.fromMemberId}-${transfer.toMemberId}`}
														style={styles.transferRow}
													>
														<ThemedText type="small">{sentence}</ThemedText>
														<ThemedText type="smallBold">
															{formatCents(transfer.amountCents)}
														</ThemedText>
													</View>
												);
											})
										)}
										<ThemedText type="small" themeColor="textSecondary">
											Suggested transfers only; nothing is recorded until
											settlement writes are built.
										</ThemedText>
									</ThemedView>

									<ThemedView type="backgroundElement" style={styles.card}>
										<ThemedText type="smallBold">Net positions</ThemedText>
										{balance.members.map((member) => {
											const name =
												member.memberId === viewerMemberId
													? "You"
													: member.displayName;
											const statement =
												member.netCents > 0
													? `is owed ${formatCents(toCents(member.netCents))}`
													: member.netCents < 0
														? `owes ${formatCents(toCents(-member.netCents))}`
														: "is settled up";
											return (
												<View key={member.memberId} style={styles.memberRow}>
													<View style={styles.memberMain}>
														<ThemedText type="small">{name}</ThemedText>
														<ThemedText type="small" themeColor="textSecondary">
															paid {formatCents(member.paidCents)} · owed{" "}
															{formatCents(member.owedCents)}
														</ThemedText>
													</View>
													<ThemedText
														type="smallBold"
														style={
															member.netCents > 0
																? { color: theme.accent }
																: member.netCents < 0
																	? styles.errorText
																	: undefined
														}
													>
														{statement}
													</ThemedText>
												</View>
											);
										})}
									</ThemedView>
								</>
							)}
						</>
					)}
				</ScrollView>
				<TripTabBar tripId={tripId ?? ""} active="balances" />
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
	amountLine: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	transferRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	memberRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	memberMain: { flex: 1, gap: Spacing.half },
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
