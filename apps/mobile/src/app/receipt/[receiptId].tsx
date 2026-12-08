import { formatCents } from "@fairshare/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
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
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
	allocatedPaymentShareCents,
	parsePaymentShareDraft,
	paymentShareDraftFromShares,
} from "@/receipts/draft";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function paramValue(value: string | string[] | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

export default function ReceiptDetailScreen() {
	const params = useLocalSearchParams<{ receiptId?: string | string[] }>();
	const receiptId = paramValue(params.receiptId);
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const sessionReady = status === "guest" || status === "account";
	const [shareDraft, setShareDraft] = useState<Record<string, string>>({});
	const [shareError, setShareError] = useState<string | null>(null);
	const [assignItemId, setAssignItemId] = useState<string | null>(null);
	const initializedShareReceipt = useRef<string | null>(null);

	const receiptQuery = useQuery({
		...trpc.receipt.get.queryOptions({ receiptId: receiptId ?? "" }),
		enabled: sessionReady && receiptId !== null,
	});
	const receipt = receiptQuery.data;
	const tripQuery = useQuery({
		...trpc.trip.get.queryOptions({ tripId: receipt?.tripId ?? "" }),
		enabled: sessionReady && receipt !== undefined,
	});
	const trip = tripQuery.data;

	useEffect(() => {
		if (
			receipt === undefined ||
			initializedShareReceipt.current === receipt.id
		) {
			return;
		}
		initializedShareReceipt.current = receipt.id;
		setShareDraft(paymentShareDraftFromShares(receipt.paymentShares));
	}, [receipt]);

	const memberName = (memberId: string): string =>
		trip?.members.find((member) => member.memberId === memberId)?.displayName ??
		"Unknown member";

	function refreshDetail(): void {
		if (receiptId === null) {
			return;
		}
		void queryClient.invalidateQueries({
			queryKey: trpc.receipt.get.queryKey({ receiptId }),
		});
	}

	function refreshList(tripId: string): void {
		void queryClient.invalidateQueries({
			queryKey: trpc.receipt.list.queryKey({ tripId }),
		});
	}

	const confirmReceipt = useMutation({
		...trpc.receipt.confirm.mutationOptions(),
		onSuccess: (updated) => {
			queryClient.setQueryData(
				trpc.receipt.get.queryKey({ receiptId: updated.id }),
				updated,
			);
			refreshList(updated.tripId);
		},
	});

	const setPaymentShares = useMutation({
		...trpc.receipt.setPaymentShares.mutationOptions(),
		onSuccess: () => {
			setShareError(null);
			refreshDetail();
		},
	});

	const setOwnClaim = useMutation({
		...trpc.claim.setOwn.mutationOptions(),
		onSuccess: () => {
			refreshDetail();
		},
	});

	const moderateClaim = useMutation({
		...trpc.claim.moderate.mutationOptions(),
		onSuccess: () => {
			refreshDetail();
		},
	});

	const assignClaim = useMutation({
		...trpc.claim.assign.mutationOptions(),
		onSuccess: () => {
			refreshDetail();
			if (receipt !== undefined) {
				void queryClient.invalidateQueries({
					queryKey: trpc.balance.getTrip.queryKey({ tripId: receipt.tripId }),
				});
			}
		},
	});

	const queryError =
		receiptQuery.error === null
			? null
			: describeDomainError(receiptQuery.error);
	const actionError =
		confirmReceipt.error !== null
			? describeDomainError(confirmReceipt.error)
			: setPaymentShares.error !== null
				? describeDomainError(setPaymentShares.error)
				: setOwnClaim.error !== null
					? describeDomainError(setOwnClaim.error)
					: moderateClaim.error !== null
						? describeDomainError(moderateClaim.error)
						: assignClaim.error !== null
							? describeDomainError(assignClaim.error)
							: null;

	function confirm(): void {
		if (receiptId === null) {
			return;
		}
		confirmReceipt.mutate({ receiptId });
	}

	const shareMemberIds = trip?.members.map((member) => member.memberId) ?? [];
	const allocatedShareCents = allocatedPaymentShareCents(
		shareDraft,
		shareMemberIds,
	);

	function updateShare(memberId: string, value: string): void {
		setShareError(null);
		setShareDraft((current) => ({ ...current, [memberId]: value }));
	}

	function setOnlyPayer(memberId: string): void {
		if (receipt === undefined) {
			return;
		}
		setShareError(null);
		setShareDraft({
			[memberId]: formatCents(receipt.totalCents, { showCurrency: false }),
		});
	}

	function saveShares(): void {
		if (receipt === undefined) {
			return;
		}
		const result = parsePaymentShareDraft({
			draft: shareDraft,
			memberIds: shareMemberIds,
			totalCents: receipt.totalCents,
		});
		if (!result.ok) {
			setShareError(result.message);
			return;
		}
		setShareError(null);
		setPaymentShares.mutate({
			receiptId: receipt.id,
			shares: [...result.shares],
		});
	}

	function renderClaims(itemId: string): ReactNode {
		if (receipt === undefined) {
			return null;
		}
		const claims = receipt.claims.filter((claim) => claim.itemId === itemId);
		if (claims.length === 0) {
			return null;
		}
		return (
			<View style={styles.claimList}>
				{claims.map((claim) => (
					<View key={claim.memberId} style={styles.claimRow}>
						<ThemedText type="small" themeColor="textSecondary">
							{claim.memberId === receipt.viewerMemberId
								? "You"
								: memberName(claim.memberId)}
						</ThemedText>
						{receipt.canModerateClaims &&
						claim.memberId !== receipt.viewerMemberId ? (
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={`Remove ${memberName(claim.memberId)}'s claim`}
								onPress={() =>
									moderateClaim.mutate({ itemId, memberId: claim.memberId })
								}
								style={({ pressed }) => pressed && styles.pressed}
							>
								<ThemedText type="link" style={styles.errorText}>
									Remove
								</ThemedText>
							</Pressable>
						) : null}
					</View>
				))}
			</View>
		);
	}

	const readyToConfirm =
		receipt?.canEdit === true &&
		receipt.items.length > 0 &&
		receipt.reconciles &&
		receipt.paymentSharesReconcile;
	const claimDisabled =
		setOwnClaim.isPending || moderateClaim.isPending || assignClaim.isPending;

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					refreshControl={
						<RefreshControl
							enabled={sessionReady}
							refreshing={receiptQuery.isRefetching}
							onRefresh={refreshDetail}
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
						<ThemedText type="subtitle">
							{receipt?.merchant ?? "Receipt"}
						</ThemedText>
						{receipt === undefined ? null : (
							<ThemedText type="small" themeColor="textSecondary">
								{receipt.purchasedAt ?? "No purchase date"} ·{" "}
								{receipt.confirmedAt === null ? "Draft" : "Confirmed"}
							</ThemedText>
						)}
					</View>

					{receiptId === null ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								This receipt link is invalid.
							</ThemedText>
						</ThemedView>
					) : null}

					{receiptQuery.isPending && sessionReady && receiptId !== null ? (
						<ThemedText type="small" themeColor="textSecondary">
							Loading receipt…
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
									void receiptQuery.refetch();
								}}
								variant="secondary"
							/>
						</ThemedView>
					)}

					{receipt === undefined ? null : (
						<>
							<ThemedView type="backgroundElement" style={styles.card}>
								<View style={styles.cardHeader}>
									<ThemedText type="smallBold">Reconciliation</ThemedText>
									<ThemedText
										type="smallBold"
										style={{
											color: receipt.reconciles
												? theme.accent
												: theme.textSecondary,
										}}
									>
										{receipt.reconciles ? "Adds up" : "Needs review"}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Items
									</ThemedText>
									<ThemedText type="small">
										{formatCents(receipt.itemsCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Extras
									</ThemedText>
									<ThemedText type="small">
										{formatCents(receipt.extrasCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Computed total
									</ThemedText>
									<ThemedText type="small">
										{formatCents(receipt.computedTotalCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="smallBold">Declared total</ThemedText>
									<ThemedText type="smallBold">
										{formatCents(receipt.totalCents)}
									</ThemedText>
								</View>
								{receipt.reconciles ? null : (
									<ThemedText type="small" style={styles.errorText}>
										Off by {formatCents(receipt.discrepancyCents)}. Edit the
										draft to fix the amounts.
									</ThemedText>
								)}
							</ThemedView>

							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Items</ThemedText>
								{receipt.items.map((item) => {
									const claimedByViewer = receipt.claims.some(
										(claim) =>
											claim.itemId === item.id &&
											claim.memberId === receipt.viewerMemberId,
									);
									return (
										<View key={item.id} style={styles.itemRow}>
											<View style={styles.itemHeading}>
												<ThemedText type="smallBold">
													{item.description}
												</ThemedText>
												<ThemedText type="small">
													{formatCents(item.totalCents)}
												</ThemedText>
											</View>
											<ThemedText type="small" themeColor="textSecondary">
												{item.quantity} × {formatCents(item.unitPriceCents)}
											</ThemedText>
											{renderClaims(item.id)}
											{receipt.confirmedAt === null ? null : (
												<View style={styles.itemActions}>
													<Pressable
														accessibilityRole="button"
														disabled={claimDisabled}
														onPress={() =>
															setOwnClaim.mutate({
																itemId: item.id,
																claimed: !claimedByViewer,
															})
														}
														style={({ pressed }) => pressed && styles.pressed}
													>
														<ThemedText type="linkPrimary">
															{claimedByViewer ? "Unclaim" : "Claim"}
														</ThemedText>
													</Pressable>
													{receipt.canModerateClaims && trip !== undefined ? (
														<Pressable
															accessibilityRole="button"
															accessibilityLabel={`Assign ${item.description}`}
															onPress={() =>
																setAssignItemId((current) =>
																	current === item.id ? null : item.id,
																)
															}
															style={({ pressed }) => pressed && styles.pressed}
														>
															<ThemedText type="link">
																{assignItemId === item.id
																	? "Close assign"
																	: "Assign"}
															</ThemedText>
														</Pressable>
													) : null}
												</View>
											)}
											{assignItemId === item.id && trip !== undefined ? (
												<View style={styles.assignPanel}>
													<ThemedText type="small" themeColor="textSecondary">
														Tap a member to add or remove their claim.
													</ThemedText>
													{trip.members.map((member) => {
														const memberClaimed = receipt.claims.some(
															(claim) =>
																claim.itemId === item.id &&
																claim.memberId === member.memberId,
														);
														return (
															<Pressable
																key={member.memberId}
																accessibilityRole="button"
																disabled={claimDisabled}
																onPress={() =>
																	assignClaim.mutate({
																		itemId: item.id,
																		memberId: member.memberId,
																		claimed: !memberClaimed,
																	})
																}
																style={({ pressed }) =>
																	pressed && styles.pressed
																}
															>
																<View style={styles.assignRow}>
																	<ThemedText type="small">
																		{member.displayName}
																		{member.isPlaceholder
																			? " (not joined)"
																			: ""}
																		{member.memberId === receipt.viewerMemberId
																			? " (you)"
																			: ""}
																	</ThemedText>
																	<ThemedText type="linkPrimary">
																		{memberClaimed ? "Remove" : "Assign"}
																	</ThemedText>
																</View>
															</Pressable>
														);
													})}
												</View>
											) : null}
										</View>
									);
								})}
							</ThemedView>

							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Payment</ThemedText>
								{receipt.canEdit && trip !== undefined ? (
									<>
										<ThemedText type="small" themeColor="textSecondary">
											Enter each payer&apos;s amount; they must add up to{" "}
											{formatCents(receipt.totalCents)}. “Full” makes one person
											the sole payer. Saving replaces the full payer set.
										</ThemedText>
										{trip.members.map((member) => (
											<View key={member.memberId} style={styles.payerRow}>
												<ThemedText type="small" style={styles.payerName}>
													{member.displayName}
												</ThemedText>
												<TextInput
													accessibilityLabel={`${member.displayName} payment amount`}
													keyboardType="decimal-pad"
													onChangeText={(value) =>
														updateShare(member.memberId, value)
													}
													placeholder="0.00"
													placeholderTextColor={theme.textSecondary}
													style={[
														styles.input,
														styles.payerInput,
														{
															backgroundColor: theme.background,
															color: theme.text,
															borderColor: theme.backgroundSelected,
														},
													]}
													value={shareDraft[member.memberId] ?? ""}
												/>
												<Pressable
													accessibilityRole="button"
													accessibilityLabel={`Set ${member.displayName} as the only payer`}
													onPress={() => setOnlyPayer(member.memberId)}
													style={({ pressed }) => pressed && styles.pressed}
												>
													<ThemedText type="linkPrimary">Full</ThemedText>
												</Pressable>
											</View>
										))}
										<View style={styles.amountLine}>
											<ThemedText type="small" themeColor="textSecondary">
												Allocated
											</ThemedText>
											<ThemedText type="small">
												{allocatedShareCents === null
													? "—"
													: formatCents(allocatedShareCents)}{" "}
												of {formatCents(receipt.totalCents)}
											</ThemedText>
										</View>
										{shareError === null ? null : (
											<ThemedText type="small" style={styles.errorText}>
												{shareError}
											</ThemedText>
										)}
										<View style={styles.payerActions}>
											<AuthButton
												label="Clear"
												onPress={() => {
													setShareError(null);
													setShareDraft({});
												}}
												variant="secondary"
											/>
											<AuthButton
												label="Save payers"
												onPress={saveShares}
												busy={setPaymentShares.isPending}
											/>
										</View>
									</>
								) : (
									<>
										{receipt.paymentShares.length === 0 ? (
											<ThemedText type="small" themeColor="textSecondary">
												No payer set. The host or receipt creator can add one.
											</ThemedText>
										) : (
											receipt.paymentShares.map((share) => (
												<View key={share.memberId} style={styles.amountLine}>
													<ThemedText type="small">
														{memberName(share.memberId)}
													</ThemedText>
													<ThemedText type="small">
														{formatCents(share.amountCents)}
													</ThemedText>
												</View>
											))
										)}
										{receipt.paymentShares.length > 0 ? (
											<ThemedText type="small" themeColor="textSecondary">
												{receipt.paymentSharesReconcile
													? "Shares match the total."
													: "Shares do not match the total."}
											</ThemedText>
										) : null}
									</>
								)}
							</ThemedView>

							{actionError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{actionError}
								</ThemedText>
							)}

							{receipt.confirmedAt === null ? (
								<View style={styles.actions}>
									{receipt.canEdit ? (
										<AuthButton
											label="Edit draft"
											onPress={() =>
												router.push({
													pathname: "/receipt/new",
													params: {
														tripId: receipt.tripId,
														receiptId: receipt.id,
													},
												})
											}
											variant="secondary"
										/>
									) : null}
									{receipt.canEdit ? (
										<AuthButton
											label="Confirm receipt"
											onPress={confirm}
											busy={confirmReceipt.isPending}
											disabled={!readyToConfirm}
										/>
									) : null}
								</View>
							) : (
								<ThemedText type="small" themeColor="textSecondary">
									This receipt is confirmed. Claims are open; financial fields
									are locked.
								</ThemedText>
							)}
						</>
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
	cardHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	amountLine: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	itemRow: {
		gap: Spacing.one,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	itemHeading: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	claimList: { gap: Spacing.one },
	itemActions: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.three,
		marginTop: Spacing.one,
	},
	assignPanel: {
		gap: Spacing.two,
		marginTop: Spacing.two,
		padding: Spacing.three,
		borderRadius: Spacing.three,
		backgroundColor: "rgba(127,127,127,0.08)",
	},
	assignRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.one,
	},
	claimRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.two,
	},
	input: {
		minHeight: 48,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 16,
	},
	payerRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	payerName: { flex: 1 },
	payerInput: { width: 112, minHeight: 44, textAlign: "right" },
	payerActions: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.two,
	},
	actions: { gap: Spacing.two },
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
