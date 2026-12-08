import { formatCents, type TripBalance, toCents } from "@fairshare/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import {
	Alert,
	Platform,
	Pressable,
	RefreshControl,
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
import { TripTabBar } from "@/components/trip-tab-bar";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
	canRecordSettlement,
	parseSettlementAmount,
	settlementAmountInput,
} from "@/settlements/payment";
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

	const [paymentTransfer, setPaymentTransfer] = useState<
		TripBalance["transfers"][number] | null
	>(null);
	const [paymentAmount, setPaymentAmount] = useState("");
	const [paymentError, setPaymentError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const viewerMember =
		viewerMemberId === null
			? undefined
			: tripQuery.data?.members.find(
					(member) => member.memberId === viewerMemberId,
				);
	const isHost = viewerMember?.isHost === true;

	const recordPayment = useMutation({
		...trpc.settlement.record.mutationOptions(),
		onSuccess: () => {
			setPaymentError(null);
			setNotice("Payment recorded.");
			closePayment();
			refresh();
		},
		onError: (error) => {
			setNotice(null);
			setPaymentError(describeDomainError(error));
		},
	});
	const voidPayment = useMutation({
		...trpc.settlement.void.mutationOptions(),
		onSuccess: () => {
			setPaymentError(null);
			setNotice("Payment voided.");
			refresh();
		},
		onError: (error) => {
			setNotice(null);
			setPaymentError(describeDomainError(error));
		},
	});

	function canRecord(transfer: TripBalance["transfers"][number]): boolean {
		return canRecordSettlement({
			viewerMemberId,
			isHost,
			fromMemberId: transfer.fromMemberId,
		});
	}

	function party(displayName: string, memberId: string): string {
		return viewerMemberId !== null && memberId === viewerMemberId
			? "You"
			: displayName;
	}

	function openPayment(transfer: TripBalance["transfers"][number]): void {
		setPaymentTransfer(transfer);
		setPaymentAmount(settlementAmountInput(transfer.amountCents));
		setPaymentError(null);
		setNotice(null);
	}

	function closePayment(): void {
		setPaymentTransfer(null);
		setPaymentAmount("");
		setPaymentError(null);
	}

	function submitPayment(): void {
		if (paymentTransfer === null || tripId === null) {
			return;
		}

		const parsed = parseSettlementAmount({
			text: paymentAmount,
			maxCents: paymentTransfer.amountCents,
		});
		if (!parsed.ok) {
			setPaymentError(parsed.message);
			return;
		}

		setPaymentError(null);
		recordPayment.mutate({
			tripId,
			fromMemberId: paymentTransfer.fromMemberId,
			toMemberId: paymentTransfer.toMemberId,
			amountCents: parsed.amountCents,
		});
	}

	function confirmVoid(settlement: TripBalance["settlements"][number]): void {
		const from = party(settlement.fromDisplayName, settlement.fromMemberId);
		const to = party(settlement.toDisplayName, settlement.toMemberId);
		const message = `${formatCents(settlement.amountCents)} from ${from} to ${to} will stop counting toward the balance. The record stays in the history.`;
		const voidIt = (): void => {
			voidPayment.mutate({ settlementId: settlement.id });
		};

		// React Native Web does not implement Alert; use the browser prompt there.
		if (Platform.OS === "web") {
			if (window.confirm(`Void this payment?\n\n${message}`)) {
				voidIt();
			}
			return;
		}

		Alert.alert("Void this payment?", message, [
			{ text: "Cancel", style: "cancel" },
			{
				text: "Void payment",
				style: "destructive",
				onPress: voidIt,
			},
		]);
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
							</ThemedView>

							{notice === null ? null : (
								<ThemedText type="small" themeColor="textSecondary">
									{notice}
								</ThemedText>
							)}
							{paymentError === null || paymentTransfer !== null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{paymentError}
								</ThemedText>
							)}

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
														<View style={styles.memberMain}>
															<ThemedText type="small">{sentence}</ThemedText>
															<ThemedText type="smallBold">
																{formatCents(transfer.amountCents)}
															</ThemedText>
														</View>
														{canRecord(transfer) ? (
															<Pressable
																accessibilityRole="button"
																onPress={() => openPayment(transfer)}
																style={({ pressed }) =>
																	pressed && styles.pressed
																}
															>
																<ThemedText type="link">
																	Record payment
																</ThemedText>
															</Pressable>
														) : null}
													</View>
												);
											})
										)}
										<ThemedText type="small" themeColor="textSecondary">
											Suggested transfers only. Recording a payment updates the
											outstanding balance.
										</ThemedText>
									</ThemedView>

									{paymentTransfer === null ? null : (
										<ThemedView type="backgroundElement" style={styles.card}>
											<ThemedText type="smallBold">Record a payment</ThemedText>
											<ThemedText type="small" themeColor="textSecondary">
												{memberName(
													balance,
													paymentTransfer.fromMemberId,
													viewerMemberId,
												)}{" "}
												pays{" "}
												{memberName(
													balance,
													paymentTransfer.toMemberId,
													viewerMemberId,
												)}{" "}
												· up to{" "}
												{formatCents(toCents(paymentTransfer.amountCents))}{" "}
												outstanding
											</ThemedText>
											<TextInput
												value={paymentAmount}
												onChangeText={setPaymentAmount}
												keyboardType="decimal-pad"
												inputMode="decimal"
												placeholder="0.00"
												accessibilityLabel="Payment amount in euros"
												style={[
													styles.input,
													{
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												placeholderTextColor={theme.textSecondary}
											/>
											{paymentError === null ? null : (
												<ThemedText type="small" style={styles.errorText}>
													{paymentError}
												</ThemedText>
											)}
											<View style={styles.actions}>
												<AuthButton
													label={
														recordPayment.isPending
															? "Recording…"
															: "Record payment"
													}
													busy={recordPayment.isPending}
													onPress={submitPayment}
												/>
												<AuthButton
													label="Cancel"
													variant="secondary"
													onPress={closePayment}
												/>
											</View>
										</ThemedView>
									)}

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

									{balance.settlements.length === 0 ? null : (
										<ThemedView type="backgroundElement" style={styles.card}>
											<ThemedText type="smallBold">
												Recorded payments
											</ThemedText>
											{balance.settlements.map((settlement) => {
												const from = party(
													settlement.fromDisplayName,
													settlement.fromMemberId,
												);
												const to = party(
													settlement.toDisplayName,
													settlement.toMemberId,
												);
												const isVoided = settlement.voidedAt !== null;
												return (
													<View key={settlement.id} style={styles.transferRow}>
														<View style={styles.memberMain}>
															<ThemedText
																type="small"
																style={isVoided ? styles.voidedText : undefined}
															>
																{from} → {to}
															</ThemedText>
															<ThemedText
																type="small"
																themeColor="textSecondary"
															>
																{formatCents(settlement.amountCents)} ·{" "}
																{settlement.recordedAt.slice(0, 10)}
																{isVoided ? " · voided" : ""}
															</ThemedText>
														</View>
														{isHost && !isVoided ? (
															<Pressable
																accessibilityRole="button"
																onPress={() => confirmVoid(settlement)}
																style={({ pressed }) =>
																	pressed && styles.pressed
																}
															>
																<ThemedText type="link">Void</ThemedText>
															</Pressable>
														) : null}
													</View>
												);
											})}
											{balance.settlementsTruncated ? (
												<ThemedText type="small" themeColor="textSecondary">
													Older payments are not shown.
												</ThemedText>
											) : null}
										</ThemedView>
									)}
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
	input: {
		minHeight: 48,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 16,
	},
	actions: { flexDirection: "row", gap: Spacing.three },
	voidedText: { textDecorationLine: "line-through", opacity: 0.7 },
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
