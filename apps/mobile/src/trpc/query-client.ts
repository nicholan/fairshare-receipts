import { QueryClient } from "@tanstack/react-query";

import { queryRetryDelay, shouldRetryQuery } from "./retry";

/**
 * Server-state defaults for the app. Authenticated trip data is memory-only:
 * no persistence plugin is installed, and a principal change clears the cache
 * before the new UI can render (see `AuthProvider`).
 */
export function createQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 30_000,
				gcTime: 5 * 60_000,
				retry: shouldRetryQuery,
				retryDelay: queryRetryDelay,
				refetchOnWindowFocus: true,
				refetchOnReconnect: true,
			},
			mutations: {
				// Trip creation is not idempotent.
				retry: 0,
			},
		},
	});
}
