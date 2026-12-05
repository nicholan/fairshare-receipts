import type { AppRouter } from "@fairshare/trpc";
import { createTRPCClient, httpLink } from "@trpc/client";

import { getAuthConfig } from "../auth/config";
import { type AuthorizedFetch, createTrpcFetch } from "./fetch";

/**
 * One request per procedure. `httpBatchLink` is intentionally not used: a
 * mixed batch is not an HTTP 401, so the local-session wrapper's refresh/retry
 * contract would be skipped, and replaying a batch could re-run mutations
 * (ADR-0009).
 */
export function createTrpcClient(getAuthorizedFetch: () => AuthorizedFetch) {
	const { apiUrl } = getAuthConfig();
	return createTRPCClient<AppRouter>({
		links: [
			httpLink({
				url: `${apiUrl}/trpc`,
				fetch: createTrpcFetch(getAuthorizedFetch),
			}),
		],
	});
}
