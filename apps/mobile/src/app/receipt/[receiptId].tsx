import { formatCents } from "@fairshare/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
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
						: null;

	function confirm(): void {
		if (receiptId === null) {
			return;
		}
		confirmReceipt.mutate({ receiptId });
	}

	function setSinglePayer(memberId: string): void {
		if (receipt === undefined) {
			return;
		}
		setPaymentShares.mutate({
			receiptId: receipt.id,
			shares: [{ memberId, amountCents: receipt.totalCents }],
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
	const claimDisabled = setOwnClaim.isPending || moderateClaim.isPending;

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
											)}
										</View>
									);
								})}
							</ThemedView>

							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Payment</ThemedText>
								{receipt.paymentShares.length === 0 ? (
									<ThemedText type="small" themeColor="textSecondary">
										No payer set. Add the person who paid the total.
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
								{receipt.canEdit && trip !== undefined ? (
									<>
										<ThemedText type="small" themeColor="textSecondary">
											Who paid? This version records one payer; split payment
											comes later.
										</ThemedText>
										<View style={styles.memberButtons}>
											{trip.members.map((member) => (
												<AuthButton
													key={member.memberId}
													label={member.displayName}
													onPress={() => setSinglePayer(member.memberId)}
													variant="secondary"
													busy={setPaymentShares.isPending}
												/>
											))}
										</View>
									</>
								) : null}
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
	claimRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.two,
	},
	memberButtons: { gap: Spacing.two },
	actions: { gap: Spacing.two },
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
