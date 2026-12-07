import { formatCents } from "@fairshare/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import {
	Alert,
	Pressable,
	RefreshControl,
	ScrollView,
	Share,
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

export default function TripDetailScreen() {
	const params = useLocalSearchParams<{ tripId?: string | string[] }>();
	const tripId = typeof params.tripId === "string" ? params.tripId : null;
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const [renamingMemberId, setRenamingMemberId] = useState<string | null>(null);
	const [renameValue, setRenameValue] = useState("");
	const [newMemberName, setNewMemberName] = useState("");
	const [memberInvite, setMemberInvite] = useState<{
		readonly memberName: string;
		readonly code: string;
		readonly expiresAt: string;
	} | null>(null);

	const sessionReady = status === "guest" || status === "account";
	const tripQuery = useQuery({
		...trpc.trip.get.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null,
	});

	const trip = tripQuery.data;
	const viewerMember = trip?.members.find(
		(member) => member.memberId === trip.viewerMemberId,
	);
	const isHost = viewerMember?.isHost === true;
	const joinCodeQuery = useQuery({
		...trpc.trip.getJoinCode.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null && isHost,
	});
	const receiptsQuery = useQuery({
		...trpc.receipt.list.queryOptions({ tripId: tripId ?? "" }),
		enabled: sessionReady && tripId !== null,
	});
	const linkRequestsQuery = useQuery({
		...trpc.trip.listMemberLinkRequests.queryOptions({
			tripId: tripId ?? "",
		}),
		enabled: sessionReady && tripId !== null && isHost,
	});
	const addMember = useMutation({
		...trpc.trip.addMember.mutationOptions(),
		onSuccess: () => {
			setNewMemberName("");
			if (tripId !== null) {
				void queryClient.invalidateQueries({
					queryKey: trpc.trip.get.queryKey({ tripId }),
				});
				void queryClient.invalidateQueries({
					queryKey: trpc.balance.getTrip.queryKey({ tripId }),
				});
			}
		},
	});
	const createMemberInvite = useMutation({
		...trpc.trip.createMemberInvite.mutationOptions(),
		onSuccess: (invite, variables) => {
			const member = trip?.members.find(
				(entry) => entry.memberId === variables.memberId,
			);
			setMemberInvite({
				memberName: member?.displayName ?? "member",
				code: invite.code,
				expiresAt: invite.expiresAt,
			});
		},
	});
	const resolveMemberLinkRequest = useMutation({
		...trpc.trip.resolveMemberLinkRequest.mutationOptions(),
		onSuccess: () => {
			if (tripId !== null) {
				void queryClient.invalidateQueries({
					queryKey: trpc.trip.get.queryKey({ tripId }),
				});
				void queryClient.invalidateQueries({
					queryKey: trpc.trip.listMemberLinkRequests.queryKey({ tripId }),
				});
				void queryClient.invalidateQueries({
					queryKey: trpc.balance.getTrip.queryKey({ tripId }),
				});
			}
		},
	});
	const renameMember = useMutation({
		...trpc.trip.renameMember.mutationOptions(),
		onSuccess: () => {
			setRenamingMemberId(null);
			if (tripId === null) {
				return;
			}
			void queryClient.invalidateQueries({
				queryKey: trpc.trip.get.queryKey({ tripId }),
			});
			void queryClient.invalidateQueries({
				queryKey: trpc.balance.getTrip.queryKey({ tripId }),
			});
		},
	});
	const rotateJoinCode = useMutation({
		...trpc.trip.rotateJoinCode.mutationOptions(),
		onSuccess: (joinCode) => {
			if (tripId === null) {
				return;
			}
			queryClient.setQueryData(
				trpc.trip.getJoinCode.queryKey({ tripId }),
				joinCode,
			);
		},
	});
	const queryError =
		tripQuery.error === null ? null : describeDomainError(tripQuery.error);
	const inviteError =
		joinCodeQuery.error === null
			? null
			: describeDomainError(joinCodeQuery.error);
	const receiptsError =
		receiptsQuery.error === null
			? null
			: describeDomainError(receiptsQuery.error);
	const receipts = receiptsQuery.data?.receipts ?? [];
	const rotateError =
		rotateJoinCode.error === null
			? null
			: describeDomainError(rotateJoinCode.error);
	const renameError =
		renameMember.error === null
			? null
			: describeDomainError(renameMember.error);
	const addMemberError =
		addMember.error === null ? null : describeDomainError(addMember.error);
	const memberInviteError =
		createMemberInvite.error === null
			? null
			: describeDomainError(createMemberInvite.error);
	const linkRequestError =
		resolveMemberLinkRequest.error === null
			? null
			: describeDomainError(resolveMemberLinkRequest.error);
	const linkRequestsError =
		linkRequestsQuery.error === null
			? null
			: describeDomainError(linkRequestsQuery.error);
	const placeholders =
		trip?.members.filter((member) => member.isPlaceholder) ?? [];
	const pendingLinks = linkRequestsQuery.data?.requests ?? [];

	async function shareMemberInvite(): Promise<void> {
		if (memberInvite === null || trip === undefined) {
			return;
		}
		try {
			await Share.share({
				message: `Join "${trip.name}" on FairShare as ${memberInvite.memberName}. Personal invite code: ${memberInvite.code}. Single use, expires ${memberInvite.expiresAt.slice(0, 10)}.`,
			});
		} catch {
			// Sharing is optional; closing the sheet or an unsupported target is
			// not an actionable error.
		}
	}

	function submitAddMember(): void {
		const displayName = newMemberName.trim();
		if (tripId === null || displayName.length === 0) {
			return;
		}
		addMember.mutate({ tripId, displayName });
	}

	function startRename(memberId: string, displayName: string): void {
		setRenamingMemberId(memberId);
		setRenameValue(displayName);
	}

	function submitRename(): void {
		const displayName = renameValue.trim();
		if (
			tripId === null ||
			renamingMemberId === null ||
			displayName.length === 0
		) {
			return;
		}
		renameMember.mutate({
			tripId,
			memberId: renamingMemberId,
			displayName,
		});
	}

	async function shareInvite(): Promise<void> {
		if (joinCodeQuery.data === undefined || trip === undefined) {
			return;
		}
		try {
			await Share.share({
				message: `Join "${trip.name}" on FairShare with code ${joinCodeQuery.data.code}`,
			});
		} catch {
			// Sharing can be cancelled or unsupported on web; the code stays visible.
		}
	}

	function confirmRotate(): void {
		Alert.alert(
			"Create a new join code?",
			"The current code stops working immediately.",
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "New code",
					style: "destructive",
					onPress: () => rotateJoinCode.mutate({ tripId: tripId ?? "" }),
				},
			],
		);
	}

	function joinCodeExpiryLabel(expiresAt: string | null): string {
		if (expiresAt === null) {
			return "This code has no expiry in the record. Create a new one.";
		}
		const expires = new Date(expiresAt);
		if (Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()) {
			return "This code has expired. Create a new one.";
		}
		return `Expires ${expiresAt.slice(0, 10)}`;
	}

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					refreshControl={
						<RefreshControl
							enabled={sessionReady}
							refreshing={tripQuery.isRefetching || receiptsQuery.isRefetching}
							onRefresh={() => {
								void tripQuery.refetch();
								void receiptsQuery.refetch();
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
								{trip.members.map((member) => {
									const canRename =
										isHost || member.memberId === trip.viewerMemberId;
									return (
										<View key={member.memberId} style={styles.memberRow}>
											{renamingMemberId === member.memberId ? (
												<View style={styles.renameRow}>
													<TextInput
														accessibilityLabel={`Rename ${member.displayName}`}
														autoFocus
														autoCapitalize="words"
														maxLength={40}
														onChangeText={setRenameValue}
														onSubmitEditing={submitRename}
														style={[
															styles.renameInput,
															{
																backgroundColor: theme.background,
																color: theme.text,
																borderColor: theme.backgroundSelected,
															},
														]}
														value={renameValue}
													/>
													<Pressable
														accessibilityRole="button"
														disabled={renameMember.isPending}
														onPress={submitRename}
														style={({ pressed }) => pressed && styles.pressed}
													>
														<ThemedText type="linkPrimary">Save</ThemedText>
													</Pressable>
													<Pressable
														accessibilityRole="button"
														onPress={() => setRenamingMemberId(null)}
														style={({ pressed }) => pressed && styles.pressed}
													>
														<ThemedText type="link" themeColor="textSecondary">
															Cancel
														</ThemedText>
													</Pressable>
												</View>
											) : (
												<>
													<View style={styles.memberMain}>
														<View style={styles.memberNameRow}>
															<ThemedText type="small">
																{member.displayName}
																{member.memberId === trip.viewerMemberId
																	? " (you)"
																	: ""}
															</ThemedText>
															{member.isPlaceholder ? (
																<ThemedText
																	type="small"
																	themeColor="textSecondary"
																>
																	Unclaimed
																</ThemedText>
															) : null}
															{member.isHost ? (
																<ThemedText
																	type="smallBold"
																	style={{ color: theme.accent }}
																>
																	Host
																</ThemedText>
															) : null}
														</View>
													</View>
													{canRename ? (
														<Pressable
															accessibilityRole="button"
															onPress={() =>
																startRename(member.memberId, member.displayName)
															}
															style={({ pressed }) => pressed && styles.pressed}
														>
															<ThemedText
																type="link"
																themeColor="textSecondary"
															>
																Rename
															</ThemedText>
														</Pressable>
													) : null}
												</>
											)}
										</View>
									);
								})}
							</View>
							{renameError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{renameError}
								</ThemedText>
							)}
						</ThemedView>
					)}

					{isHost && trip !== undefined ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Add members</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Add people before they join. You can assign their items after
								the receipt is confirmed.
							</ThemedText>
							<View style={styles.addMemberRow}>
								<TextInput
									accessibilityLabel="New member name"
									autoCapitalize="words"
									maxLength={40}
									onChangeText={setNewMemberName}
									placeholder="Name"
									placeholderTextColor={theme.textSecondary}
									style={[
										styles.renameInput,
										{
											backgroundColor: theme.background,
											color: theme.text,
											borderColor: theme.backgroundSelected,
										},
									]}
									value={newMemberName}
								/>
								<AuthButton
									label="Add"
									onPress={submitAddMember}
									busy={addMember.isPending}
									disabled={newMemberName.trim().length === 0}
								/>
							</View>
							{addMemberError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{addMemberError}
								</ThemedText>
							)}

							{placeholders.length === 0 ? null : (
								<>
									<ThemedText type="smallBold">Unclaimed members</ThemedText>
									{placeholders.map((member) => (
										<View key={member.memberId} style={styles.placeholderRow}>
											<ThemedText type="small">{member.displayName}</ThemedText>
											<Pressable
												accessibilityRole="button"
												disabled={createMemberInvite.isPending}
												onPress={() =>
													createMemberInvite.mutate({
														tripId: trip.id,
														memberId: member.memberId,
													})
												}
												style={({ pressed }) => pressed && styles.pressed}
											>
												<ThemedText type="linkPrimary">Get invite</ThemedText>
											</Pressable>
										</View>
									))}
								</>
							)}

							{memberInvite === null ? null : (
								<View style={styles.inviteCard}>
									<ThemedText type="smallBold">
										Invite for {memberInvite.memberName}
									</ThemedText>
									<ThemedText selectable type="code" style={styles.inviteCode}>
										{memberInvite.code}
									</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										Single use, expires {memberInvite.expiresAt.slice(0, 10)}.
										Send it privately.
									</ThemedText>
									<View style={styles.inviteActions}>
										<AuthButton
											label="Share invite"
											onPress={() => void shareMemberInvite()}
										/>
										<AuthButton
											label="Done"
											onPress={() => setMemberInvite(null)}
											variant="secondary"
										/>
									</View>
								</View>
							)}
							{memberInviteError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{memberInviteError}
								</ThemedText>
							)}

							{linkRequestsError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{linkRequestsError}
								</ThemedText>
							)}
							{pendingLinks.length === 0 ? null : (
								<>
									<ThemedText type="smallBold">Link requests</ThemedText>
									{pendingLinks.map((request) => (
										<View key={request.requestId} style={styles.linkRequestRow}>
											<ThemedText type="small" style={styles.linkRequestText}>
												{request.requesterDisplayName} wants to link to{" "}
												{request.placeholderDisplayName}
											</ThemedText>
											<View style={styles.linkActions}>
												<Pressable
													accessibilityRole="button"
													onPress={() =>
														resolveMemberLinkRequest.mutate({
															tripId: trip.id,
															requestId: request.requestId,
															approve: true,
														})
													}
													style={({ pressed }) => pressed && styles.pressed}
												>
													<ThemedText type="linkPrimary">Approve</ThemedText>
												</Pressable>
												<Pressable
													accessibilityRole="button"
													onPress={() =>
														resolveMemberLinkRequest.mutate({
															tripId: trip.id,
															requestId: request.requestId,
															approve: false,
														})
													}
													style={({ pressed }) => pressed && styles.pressed}
												>
													<ThemedText type="link" themeColor="textSecondary">
														Deny
													</ThemedText>
												</Pressable>
											</View>
										</View>
									))}
								</>
							)}
							{linkRequestError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{linkRequestError}
								</ThemedText>
							)}
						</ThemedView>
					) : null}

					{trip === undefined ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<View style={styles.sectionHeader}>
								<ThemedText type="smallBold">Receipts</ThemedText>
								<Pressable
									accessibilityRole="button"
									onPress={() =>
										router.push({
											pathname: "/receipt/new",
											params: { tripId: trip.id },
										})
									}
									style={({ pressed }) => pressed && styles.pressed}
								>
									<ThemedText type="linkPrimary">Add receipt</ThemedText>
								</Pressable>
							</View>

							{receiptsQuery.isPending ? (
								<ThemedText type="small" themeColor="textSecondary">
									Loading receipts…
								</ThemedText>
							) : null}
							{receiptsError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{receiptsError}
								</ThemedText>
							)}
							{receiptsQuery.isSuccess && receipts.length === 0 ? (
								<ThemedText type="small" themeColor="textSecondary">
									No receipts yet. Add one after a shared meal.
								</ThemedText>
							) : null}
							{receiptsQuery.data?.truncated === true ? (
								<ThemedText type="small" themeColor="textSecondary">
									Showing the newest {receipts.length} receipts.
								</ThemedText>
							) : null}
							{receipts.map((receipt) => (
								<Pressable
									key={receipt.id}
									accessibilityRole="button"
									accessibilityLabel={`Open ${receipt.merchant ?? "receipt"}`}
									onPress={() =>
										router.push({
											pathname: "/receipt/[receiptId]",
											params: { receiptId: receipt.id },
										})
									}
									style={({ pressed }) => pressed && styles.pressed}
								>
									<View style={styles.receiptRow}>
										<View style={styles.receiptMain}>
											<ThemedText type="smallBold">
												{receipt.merchant ?? "Untitled receipt"}
											</ThemedText>
											<ThemedText type="small" themeColor="textSecondary">
												{receipt.purchasedAt ?? receipt.createdAt.slice(0, 10)}
												{" · "}
												{receipt.itemCount} item
												{receipt.itemCount === 1 ? "" : "s"}
											</ThemedText>
										</View>
										<View style={styles.receiptAmount}>
											<ThemedText type="smallBold">
												{formatCents(receipt.totalCents)}
											</ThemedText>
											<ThemedText type="small" themeColor="textSecondary">
												{receipt.confirmedAt !== null
													? "Confirmed"
													: receipt.reconciles
														? "Draft"
														: "Needs review"}
											</ThemedText>
										</View>
									</View>
								</Pressable>
							))}
						</ThemedView>
					)}

					{trip === undefined ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<View style={styles.sectionHeader}>
								<ThemedText type="smallBold">Balances</ThemedText>
								<Pressable
									accessibilityRole="button"
									onPress={() =>
										router.push({
											pathname: "/balance",
											params: { tripId: trip.id },
										})
									}
									style={({ pressed }) => pressed && styles.pressed}
								>
									<ThemedText type="linkPrimary">Open balances</ThemedText>
								</Pressable>
							</View>
							<ThemedText type="small" themeColor="textSecondary">
								Who owes whom across confirmed receipts.
							</ThemedText>
						</ThemedView>
					)}

					{isHost ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Invite</ThemedText>
							{joinCodeQuery.isPending ? (
								<ThemedText type="small" themeColor="textSecondary">
									Loading the join code…
								</ThemedText>
							) : null}
							{inviteError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{inviteError}
								</ThemedText>
							)}
							{joinCodeQuery.data === undefined ? null : (
								<>
									<ThemedText
										selectable
										type="subtitle"
										style={styles.joinCode}
									>
										{joinCodeQuery.data.code}
									</ThemedText>
									<ThemedText type="small" themeColor="textSecondary">
										{joinCodeExpiryLabel(joinCodeQuery.data.expiresAt)}
									</ThemedText>
									<View style={styles.inviteActions}>
										<AuthButton
											label="Share"
											onPress={() => {
												void shareInvite();
											}}
											variant="secondary"
										/>
										<AuthButton
											label="New code"
											onPress={confirmRotate}
											variant="secondary"
											busy={rotateJoinCode.isPending}
										/>
									</View>
									{rotateError === null ? null : (
										<ThemedText type="small" style={styles.errorText}>
											{rotateError}
										</ThemedText>
									)}
								</>
							)}
						</ThemedView>
					) : null}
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
	joinCode: {
		fontSize: 32,
		letterSpacing: 6,
		fontWeight: "700",
	},
	inviteActions: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.two,
	},
	memberList: { gap: Spacing.two },
	memberMain: { flex: 1 },
	memberNameRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	renameRow: {
		flex: 1,
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	addMemberRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	placeholderRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.one,
	},
	inviteCard: {
		gap: Spacing.two,
		padding: Spacing.three,
		borderRadius: Spacing.three,
		backgroundColor: "rgba(127,127,127,0.08)",
	},
	inviteCode: { fontSize: 20, letterSpacing: 2, flexWrap: "wrap" },
	linkRequestRow: { gap: Spacing.one },
	linkRequestText: { flexShrink: 1 },
	linkActions: {
		flexDirection: "row",
		gap: Spacing.three,
	},
	renameInput: {
		flex: 1,
		minHeight: 40,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.two,
		paddingVertical: Spacing.one,
		fontSize: 14,
	},
	sectionHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	receiptRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	receiptMain: { flex: 1, gap: Spacing.half },
	receiptAmount: { alignItems: "flex-end", gap: Spacing.half },
	memberRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
