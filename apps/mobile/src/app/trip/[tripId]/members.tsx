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
import { TripTabBar } from "@/components/trip-tab-bar";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function formatInviteTime(expiresAt: string): string {
	const date = new Date(expiresAt);
	if (Number.isNaN(date.getTime())) {
		return "shortly";
	}
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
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

export default function TripMembersScreen() {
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
		readonly isRecovery: boolean;
	} | null>(null);
	const [recoverySourceId, setRecoverySourceId] = useState<string | null>(null);
	const [recoveryTargetId, setRecoveryTargetId] = useState<string | null>(null);
	const [placeholderSourceId, setPlaceholderSourceId] = useState<string | null>(
		null,
	);
	const [placeholderTargetId, setPlaceholderTargetId] = useState<string | null>(
		null,
	);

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
	const linkRequestsQuery = useQuery({
		...trpc.trip.listMemberLinkRequests.queryOptions({
			tripId: tripId ?? "",
		}),
		enabled: sessionReady && tripId !== null && isHost,
	});
	const recoveryQuery = useQuery({
		...trpc.trip.listRecoveryCandidates.queryOptions({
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
				isRecovery: member?.isPlaceholder === false,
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
	const linkMember = useMutation({
		...trpc.trip.linkMember.mutationOptions(),
		onSuccess: () => {
			setRecoverySourceId(null);
			setRecoveryTargetId(null);
			setPlaceholderSourceId(null);
			setPlaceholderTargetId(null);
			if (tripId !== null) {
				void queryClient.invalidateQueries({
					queryKey: trpc.trip.get.queryKey({ tripId }),
				});
				void queryClient.invalidateQueries({
					queryKey: trpc.trip.listRecoveryCandidates.queryKey({ tripId }),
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
	const recoveryError =
		recoveryQuery.error === null
			? null
			: describeDomainError(recoveryQuery.error);
	const linkMemberError =
		linkMember.error === null ? null : describeDomainError(linkMember.error);
	const recoverySources = recoveryQuery.data?.sources ?? [];
	const recoveryTargets = recoveryQuery.data?.targets ?? [];
	const placeholders =
		trip?.members.filter((member) => member.isPlaceholder) ?? [];
	const pendingLinks = linkRequestsQuery.data?.requests ?? [];

	async function shareMemberInvite(): Promise<void> {
		if (memberInvite === null || trip === undefined) {
			return;
		}
		try {
			await Share.share({
				message: `Join "${trip.name}" on FairShare as ${memberInvite.memberName}. Personal invite code: ${memberInvite.code}. Single use, expires at ${formatInviteTime(memberInvite.expiresAt)}.`,
			});
		} catch {
			// Sharing is optional; closing the sheet or an unsupported target is
			// not an actionable error.
		}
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

	function confirmRecovery(): void {
		if (trip === undefined) {
			return;
		}
		const source = recoverySources.find(
			(member) => member.memberId === recoverySourceId,
		);
		const target = recoveryTargets.find(
			(member) => member.memberId === recoveryTargetId,
		);
		if (source === undefined || target === undefined) {
			return;
		}
		Alert.alert(
			"Link these members?",
			`${source.displayName}'s claims and payment shares move to ${target.displayName}. This cannot be undone.`,
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Link members",
					style: "destructive",
					onPress: () =>
						linkMember.mutate({
							tripId: trip.id,
							sourceMemberId: source.memberId,
							targetMemberId: target.memberId,
						}),
				},
			],
		);
	}

	function confirmPlaceholderMerge(): void {
		if (trip === undefined) {
			return;
		}
		const source = placeholders.find(
			(member) => member.memberId === placeholderSourceId,
		);
		const target = recoveryTargets.find(
			(member) => member.memberId === placeholderTargetId,
		);
		if (source === undefined || target === undefined) {
			return;
		}
		Alert.alert(
			"Merge this placeholder?",
			`${source.displayName}'s item claims and payment shares move to ${target.displayName}. The placeholder is removed. This cannot be undone.`,
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Merge placeholder",
					style: "destructive",
					onPress: () =>
						linkMember.mutate({
							tripId: trip.id,
							sourceMemberId: source.memberId,
							targetMemberId: target.memberId,
						}),
				},
			],
		);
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

	async function refresh(): Promise<void> {
		await Promise.all([
			tripQuery.refetch(),
			...(isHost ? [joinCodeQuery.refetch(), linkRequestsQuery.refetch()] : []),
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
							refreshing={tripQuery.isRefetching}
							onRefresh={() => void refresh()}
						/>
					}
				>
					<View style={styles.header}>
						<Pressable
							accessibilityRole="button"
							onPress={() => router.back()}
							style={({ pressed }) => pressed && styles.pressed}
						>
							<ThemedText type="link" themeColor="textSecondary">
								Back
							</ThemedText>
						</Pressable>
						<ThemedText type="subtitle">Members</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							{trip?.name ?? "Trip members"}
						</ThemedText>
					</View>

					{tripQuery.isPending ? (
						<ThemedText type="small" themeColor="textSecondary">
							Loading members…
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
																	Not joined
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

					{isHost && trip !== undefined && recoverySources.length > 0 ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Recover a member</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								If someone lost access, move an old guest membership’s claims
								and payment shares into their new membership. This cannot be
								undone.
							</ThemedText>
							<ThemedText type="smallBold">Old guest membership</ThemedText>
							<View style={styles.recoveryList}>
								{recoverySources.map((member) => {
									const selected = member.memberId === recoverySourceId;
									return (
										<View
											key={member.memberId}
											style={styles.recoverySourceRow}
										>
											<Pressable
												accessibilityRole="button"
												accessibilityState={{ selected }}
												onPress={() => {
													setRecoverySourceId(member.memberId);
													if (member.memberId === recoveryTargetId) {
														setRecoveryTargetId(null);
													}
												}}
												style={({ pressed }) => [
													styles.recoveryOption,
													styles.recoveryOptionFlex,
													{
														backgroundColor: selected
															? theme.backgroundSelected
															: theme.background,
														borderColor: selected
															? theme.accent
															: theme.backgroundSelected,
													},
													pressed && styles.pressed,
												]}
											>
												<ThemedText type="small">
													{member.displayName}
												</ThemedText>
											</Pressable>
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
												<ThemedText type="linkPrimary">
													Recovery invite
												</ThemedText>
											</Pressable>
										</View>
									);
								})}
							</View>
							<ThemedText type="smallBold">New membership</ThemedText>
							<View style={styles.recoveryList}>
								{recoveryTargets
									.filter((member) => member.memberId !== recoverySourceId)
									.map((member) => {
										const selected = member.memberId === recoveryTargetId;
										return (
											<Pressable
												key={member.memberId}
												accessibilityRole="button"
												accessibilityState={{ selected }}
												onPress={() => setRecoveryTargetId(member.memberId)}
												style={({ pressed }) => [
													styles.recoveryOption,
													{
														backgroundColor: selected
															? theme.backgroundSelected
															: theme.background,
														borderColor: selected
															? theme.accent
															: theme.backgroundSelected,
													},
													pressed && styles.pressed,
												]}
											>
												<ThemedText type="small">
													{member.displayName}
												</ThemedText>
											</Pressable>
										);
									})}
							</View>
							<AuthButton
								label="Link members"
								onPress={confirmRecovery}
								variant="secondary"
								disabled={
									recoverySourceId === null ||
									recoveryTargetId === null ||
									linkMember.isPending
								}
								busy={linkMember.isPending}
							/>
							{recoveryError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{recoveryError}
								</ThemedText>
							)}
							{linkMemberError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{linkMemberError}
								</ThemedText>
							)}
						</ThemedView>
					) : null}

					{isHost &&
					trip !== undefined &&
					placeholders.length > 0 &&
					recoveryTargets.length > 0 ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Merge a placeholder</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Someone joined as a new member without selecting their
								placeholder. Move the placeholder’s claims and payment shares to
								their membership.
							</ThemedText>
							<ThemedText type="smallBold">Placeholder</ThemedText>
							<View style={styles.recoveryList}>
								{placeholders.map((member) => {
									const selected = member.memberId === placeholderSourceId;
									return (
										<Pressable
											key={member.memberId}
											accessibilityRole="button"
											accessibilityState={{ selected }}
											onPress={() => setPlaceholderSourceId(member.memberId)}
											style={({ pressed }) => [
												styles.recoveryOption,
												{
													backgroundColor: selected
														? theme.backgroundSelected
														: theme.background,
													borderColor: selected
														? theme.accent
														: theme.backgroundSelected,
												},
												pressed && styles.pressed,
											]}
										>
											<ThemedText type="small">{member.displayName}</ThemedText>
										</Pressable>
									);
								})}
							</View>
							<ThemedText type="smallBold">Member to keep</ThemedText>
							<View style={styles.recoveryList}>
								{recoveryTargets.map((member) => {
									const selected = member.memberId === placeholderTargetId;
									return (
										<Pressable
											key={member.memberId}
											accessibilityRole="button"
											accessibilityState={{ selected }}
											onPress={() => setPlaceholderTargetId(member.memberId)}
											style={({ pressed }) => [
												styles.recoveryOption,
												{
													backgroundColor: selected
														? theme.backgroundSelected
														: theme.background,
													borderColor: selected
														? theme.accent
														: theme.backgroundSelected,
												},
												pressed && styles.pressed,
											]}
										>
											<ThemedText type="small">{member.displayName}</ThemedText>
										</Pressable>
									);
								})}
							</View>
							<AuthButton
								label="Merge placeholder"
								onPress={confirmPlaceholderMerge}
								variant="secondary"
								disabled={
									placeholderSourceId === null ||
									placeholderTargetId === null ||
									linkMember.isPending
								}
								busy={linkMember.isPending}
							/>
							{linkMemberError === null ? null : (
								<ThemedText type="small" style={styles.errorText}>
									{linkMemberError}
								</ThemedText>
							)}
						</ThemedView>
					) : null}

					{isHost && trip !== undefined ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Add members</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Offline members do not need the app. Assign their items and
								payment now; they can claim the member later with an optional
								invite.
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
									<ThemedText type="smallBold">Offline members</ThemedText>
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
												<ThemedText type="linkPrimary">
													Optional invite
												</ThemedText>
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
										Optional: lets this person claim the member and its history.
										Single use, expires at{" "}
										{formatInviteTime(memberInvite.expiresAt)}. Send it
										privately.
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
									<ThemedText type="smallBold">Claim requests</ThemedText>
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

					{isHost ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Trip invite</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								Anyone with this code can join as a new member.
							</ThemedText>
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
				<TripTabBar tripId={tripId ?? ""} active="members" />
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: { flex: 1, width: "100%" },
	scrollView: { flex: 1, width: "100%" },
	scrollContent: {
		width: "100%",
		maxWidth: MaxContentWidth,
		alignSelf: "center",
		paddingHorizontal: Spacing.four,
		paddingTop: Spacing.five,
		paddingBottom: Spacing.five,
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
	memberRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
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
	recoveryList: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.two,
	},
	recoveryOption: {
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
	},
	recoveryOptionFlex: { flex: 1 },
	recoverySourceRow: {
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
	errorText: { color: "#c2410c" },
	pressed: { opacity: 0.6 },
});
