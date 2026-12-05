import type { AppRouter } from "@fairshare/trpc";
import { useQueryClient } from "@tanstack/react-query";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import { type ReactNode, useRef, useState } from "react";

import { useAuth } from "../auth/auth-context";
import { hasAuthConfig } from "../auth/config";
import { ThemedText } from "../components/themed-text";
import { ThemedView } from "../components/themed-view";
import { createTrpcClient } from "./client";
import type { AuthorizedFetch } from "./fetch";

const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();

export { useTRPC };

/**
 * Must be inside both `QueryClientProvider` and `AuthProvider`: it uses the
 * shared QueryClient and the local-session-aware `authorizedFetch`. The client
 * is created once per render tree; the ref keeps it pointed at the latest auth
 * callback without recreating links or the cache.
 */
export function TrpcProvider({ children }: { readonly children: ReactNode }) {
	const { authorizedFetch } = useAuth();
	const queryClient = useQueryClient();
	const authorizedFetchRef = useRef<AuthorizedFetch>(authorizedFetch);
	authorizedFetchRef.current = authorizedFetch;
	const [trpcClient] = useState(() =>
		hasAuthConfig() ? createTrpcClient(() => authorizedFetchRef.current) : null,
	);

	if (trpcClient === null) {
		return (
			<ThemedView
				style={{ flex: 1, justifyContent: "center", padding: 24, gap: 8 }}
			>
				<ThemedText type="smallBold">
					App configuration is incomplete
				</ThemedText>
				<ThemedText type="small" themeColor="textSecondary">
					Set EXPO_PUBLIC_API_URL and the Supabase public values, then reload
					the app.
				</ThemedText>
			</ThemedView>
		);
	}

	return (
		<TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
			{children}
		</TRPCProvider>
	);
}
