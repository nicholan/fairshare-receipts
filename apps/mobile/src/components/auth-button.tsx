import { Pressable, StyleSheet } from "react-native";

import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

import { ThemedText } from "./themed-text";

export interface AuthButtonProps {
	readonly label: string;
	readonly onPress: () => void;
	readonly variant?: "primary" | "secondary" | "danger";
	readonly disabled?: boolean;
	readonly busy?: boolean;
}

export function AuthButton({
	label,
	onPress,
	variant = "primary",
	disabled = false,
	busy = false,
}: AuthButtonProps) {
	const theme = useTheme();
	const isDisabled = disabled || busy;
	const background =
		variant === "primary"
			? theme.accent
			: variant === "danger"
				? theme.backgroundSelected
				: theme.backgroundElement;
	const color =
		variant === "primary"
			? theme.accentText
			: variant === "danger"
				? "#C3392C"
				: theme.text;

	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ disabled: isDisabled, busy }}
			disabled={isDisabled}
			onPress={onPress}
			style={({ pressed }) => [
				styles.button,
				{
					backgroundColor: background,
					opacity: isDisabled ? 0.5 : pressed ? 0.75 : 1,
				},
			]}
		>
			<ThemedText type="smallBold" style={{ color }}>
				{busy ? "Working…" : label}
			</ThemedText>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	button: {
		minHeight: 48,
		paddingHorizontal: Spacing.four,
		paddingVertical: Spacing.two,
		borderRadius: Spacing.three,
		alignItems: "center",
		justifyContent: "center",
	},
});
