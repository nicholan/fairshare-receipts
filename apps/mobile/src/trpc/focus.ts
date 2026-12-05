import { focusManager } from "@tanstack/react-query";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

/**
 * TanStack Query can only observe browser focus on web. Native needs AppState
 * to refetch stale queries when the app returns to the foreground.
 */
export function useNativeFocusManager(): void {
	useEffect(() => {
		if (Platform.OS === "web") {
			return;
		}
		const subscription = AppState.addEventListener("change", (status) => {
			focusManager.setFocused(status === "active");
		});
		return () => subscription.remove();
	}, []);
}
