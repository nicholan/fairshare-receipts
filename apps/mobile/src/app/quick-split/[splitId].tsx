import { formatCents, type QuickSplitDetail, toCents } from "@fairshare/shared";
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
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function paramValue(value: string | string[] | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

export default function SavedQuickSplitScreen() {
	const params = useLocalSearchParams<{ splitId?: string | string[] }>();
	const splitId = paramValue(params.splitId);
	const { status } = useAuth();
	const trpc = useTRPC();
	const router = useRouter();
	const sessionReady = status === "guest" || status === "account";
	const splitQuery = useQuery({
		...trpc.quickSplit.get.queryOptions({ splitId: splitId ?? "" }),
		enabled: sessionReady && splitId !== null,
	});
	const split = splitQuery.data;
	const error =
		splitQuery.error === null ? null : describeDomainError(splitQuery.error);

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					refreshControl={
						<RefreshControl
							enabled={sessionReady}
							refreshing={splitQuery.isRefetching}
							onRefresh={() => {
								void splitQuery.refetch();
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
						<ThemedText type="subtitle">
							{split?.title ?? "Saved receipt"}
						</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Read-only saved quick receipt
						</ThemedText>
					</View>

					{error === null ? null : (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								{error}
							</ThemedText>
							<AuthButton
								label="Try again"
								onPress={() => {
									void splitQuery.refetch();
								}}
								variant="secondary"
							/>
						</ThemedView>
					)}

					{split === undefined ? (
						splitQuery.isPending ? (
							<ThemedText type="small" themeColor="textSecondary">
								Loading saved receipt…
							</ThemedText>
						) : null
					) : (
						<SavedSplitBody split={split} />
					)}
				</ScrollView>
			</SafeAreaView>
		</ThemedView>
	);
}

function SavedSplitBody({ split }: { readonly split: QuickSplitDetail }) {
	const memberName = (memberId: string): string =>
		split.members.find((member) => member.id === memberId)?.name ?? "Unknown";
	const unclaimedCents = toCents(
		split.unclaimedItemsCents + split.unclaimedExtrasCents,
	);

	return (
		<>
			<ThemedView type="backgroundElement" style={styles.card}>
				{split.merchant === null ? null : (
					<ThemedText type="smallBold">{split.merchant}</ThemedText>
				)}
				<View style={styles.amountLine}>
					<ThemedText type="small" themeColor="textSecondary">
						Receipt total
					</ThemedText>
					<ThemedText type="smallBold">
						{formatCents(split.totalCents)}
					</ThemedText>
				</View>
				{split.purchasedAt === null ? null : (
					<View style={styles.amountLine}>
						<ThemedText type="small" themeColor="textSecondary">
							Purchased
						</ThemedText>
						<ThemedText type="small">{split.purchasedAt}</ThemedText>
					</View>
				)}
				<View style={styles.amountLine}>
					<ThemedText type="small" themeColor="textSecondary">
						Saved
					</ThemedText>
					<ThemedText type="small">{split.createdAt.slice(0, 10)}</ThemedText>
				</View>
			</ThemedView>

			<ThemedView type="backgroundElement" style={styles.card}>
				<ThemedText type="smallBold">Items and claims</ThemedText>
				{split.items.map((item) => (
					<View key={item.id} style={styles.itemRow}>
						<View style={styles.itemHeader}>
							<ThemedText type="smallBold">{item.description}</ThemedText>
							<ThemedText type="small">
								{formatCents(item.totalCents)}
							</ThemedText>
						</View>
						<ThemedText type="small" themeColor="textSecondary">
							{item.claimantIds.length === 0
								? "Unclaimed"
								: `Claimed by ${item.claimantIds.map(memberName).join(", ")}`}
						</ThemedText>
					</View>
				))}
			</ThemedView>

			<ThemedView type="backgroundElement" style={styles.card}>
				<ThemedText type="smallBold">Per-person totals</ThemedText>
				{split.members.map((member) => (
					<View key={member.id} style={styles.amountLine}>
						<ThemedText type="smallBold">{member.name}</ThemedText>
						<ThemedText type="smallBold">
							{formatCents(member.totalCents)}
						</ThemedText>
					</View>
				))}
				{unclaimedCents > 0 ? (
					<View style={styles.amountLine}>
						<ThemedText type="small" style={styles.errorText}>
							Unclaimed
						</ThemedText>
						<ThemedText type="small" style={styles.errorText}>
							{formatCents(unclaimedCents)}
						</ThemedText>
					</View>
				) : null}
				<View style={[styles.amountLine, styles.totalLine]}>
					<ThemedText type="smallBold">Receipt total</ThemedText>
					<ThemedText type="smallBold">
						{formatCents(split.totalCents)}
					</ThemedText>
				</View>
			</ThemedView>
		</>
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
	itemRow: {
		gap: Spacing.one,
		paddingVertical: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	itemHeader: {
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
	totalLine: {
		paddingTop: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	errorText: { color: "#C3392C" },
	pressed: { opacity: 0.7 },
});
