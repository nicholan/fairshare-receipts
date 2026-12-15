import { QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useCallback, useState } from "react";
import { useColorScheme } from "react-native";

import { AuthProvider } from "@/auth/auth-context";
import { SignedOutRouteGuard } from "@/auth/route-guard";
import { AnimatedSplashOverlay } from "@/components/animated-icon";
import { useNativeFocusManager } from "@/trpc/focus";
import { TrpcProvider } from "@/trpc/provider";
import { createQueryClient } from "@/trpc/query-client";

SplashScreen.preventAutoHideAsync();

function NativeFocusManager() {
	useNativeFocusManager();
	return null;
}

export default function RootLayout() {
	const colorScheme = useColorScheme();
	const [queryClient] = useState(createQueryClient);
	const clearSessionCache = useCallback(() => {
		void queryClient.cancelQueries();
		queryClient.clear();
	}, [queryClient]);

	return (
		<ThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
			<QueryClientProvider client={queryClient}>
				<AuthProvider onSessionBoundary={clearSessionCache}>
					<SignedOutRouteGuard />
					<NativeFocusManager />
					<AnimatedSplashOverlay />
					<TrpcProvider>
						<Stack screenOptions={{ headerShown: false }}>
							<Stack.Screen name="(tabs)" />
							<Stack.Screen
								name="trip/new"
								options={{ presentation: "modal" }}
							/>
							<Stack.Screen
								name="trip/join"
								options={{ presentation: "modal" }}
							/>
							<Stack.Screen name="trip/[tripId]" />
							<Stack.Screen name="trip/[tripId]/balances" />
							<Stack.Screen name="trip/[tripId]/members" />
							<Stack.Screen
								name="receipt/new"
								options={{ presentation: "modal" }}
							/>
							<Stack.Screen
								name="receipt/scan"
								options={{ presentation: "modal" }}
							/>
							<Stack.Screen name="receipt/[receiptId]" />
							<Stack.Screen name="quick-split/[splitId]" />
							<Stack.Screen
								name="auth/sign-in"
								options={{ presentation: "modal" }}
							/>
							<Stack.Screen
								name="auth/link-device"
								options={{ presentation: "modal" }}
							/>
						</Stack>
					</TrpcProvider>
				</AuthProvider>
			</QueryClientProvider>
		</ThemeProvider>
	);
}
