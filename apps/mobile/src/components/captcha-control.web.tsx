import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { Spacing } from "@/constants/theme";

export interface CaptchaControlProps {
	readonly siteKey: string | null;
	readonly resetKey: number;
	readonly disabled?: boolean;
	readonly onToken: (token: string | null) => void;
}

/** Web renders Turnstile inline; no browser hop is needed. */
export function CaptchaControl({
	siteKey,
	resetKey,
	disabled = false,
	onToken,
}: CaptchaControlProps) {
	const [message, setMessage] = useState<string | null>(null);

	useEffect(() => {
		// `resetKey` intentionally clears stale verification errors.
		void resetKey;
		setMessage(null);
	}, [resetKey]);

	if (siteKey === null) {
		return null;
	}

	return (
		<View style={styles.container}>
			{disabled ? null : (
				<ThemedText type="small" themeColor="textSecondary">
					Verify you are human before continuing.
				</ThemedText>
			)}
			<TurnstileWidget
				siteKey={siteKey}
				resetKey={resetKey}
				onToken={onToken}
				onError={setMessage}
			/>
			{message === null ? null : (
				<ThemedText type="small" themeColor="textSecondary">
					{message}
				</ThemedText>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		gap: Spacing.two,
		alignItems: "stretch",
	},
});
