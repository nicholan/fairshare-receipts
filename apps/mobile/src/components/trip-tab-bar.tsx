import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type TripTab = "receipts" | "balances" | "members";

interface TripTabBarProps {
	readonly tripId: string;
	readonly active: TripTab;
}

/** Bottom navigation shared by a trip's receipts, balances, and members pages. */
export function TripTabBar({ tripId, active }: TripTabBarProps) {
	const router = useRouter();
	const theme = useTheme();
	const insets = useSafeAreaInsets();

	function open(tab: TripTab): void {
		if (tab === active) {
			return;
		}
		const pathname =
			tab === "receipts"
				? "/trip/[tripId]"
				: tab === "balances"
					? "/trip/[tripId]/balances"
					: "/trip/[tripId]/members";
		// Replace rather than push: switching tabs must not grow the back stack,
		// so the back gesture always returns to the trips list.
		router.replace({ pathname, params: { tripId } });
	}

	return (
		<ThemedView
			type="backgroundElement"
			style={[
				styles.bar,
				{
					paddingBottom: Math.max(insets.bottom, Spacing.two),
					borderTopColor: theme.backgroundSelected,
				},
			]}
		>
			{(["receipts", "balances", "members"] as const).map((tab) => {
				const selected = tab === active;
				return (
					<Pressable
						key={tab}
						accessibilityRole="tab"
						accessibilityState={{ selected }}
						accessibilityLabel={
							tab === "receipts"
								? "Receipts"
								: tab === "balances"
									? "Balances"
									: "Members"
						}
						onPress={() => open(tab)}
						style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
					>
						<View
							style={[
								styles.indicator,
								selected && { backgroundColor: theme.accent },
							]}
						/>
						<ThemedText
							type={selected ? "smallBold" : "small"}
							themeColor={selected ? "text" : "textSecondary"}
						>
							{tab === "receipts"
								? "Receipts"
								: tab === "balances"
									? "Balances"
									: "Members"}
						</ThemedText>
					</Pressable>
				);
			})}
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	bar: {
		width: "100%",
		flexDirection: "row",
		borderTopWidth: StyleSheet.hairlineWidth,
		paddingTop: Spacing.two,
	},
	tab: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		gap: Spacing.one,
		minHeight: 44,
	},
	indicator: {
		width: 28,
		height: 3,
		borderRadius: 2,
		backgroundColor: "transparent",
	},
	pressed: { opacity: 0.6 },
});
