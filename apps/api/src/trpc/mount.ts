import { appRouter } from "@fairshare/trpc/router";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { clientIdentifier } from "../http/rate-limit";
import type { AppContext } from "../types";
import { createAppServices } from "./services";

export interface TrpcHandlerOptions {
	/** The app's injected clock, shared with the auth middleware in tests. */
	readonly now: () => Date;
}

/**
 * Mounts the pure tRPC router without duplicating session resolution: the
 * global middleware already populated `db` and `auth`. The context exposes only
 * the caller shape and service ports (ADR-0009).
 */
export function createTrpcHandler(options: TrpcHandlerOptions) {
	return async function handleTrpcRequest(c: AppContext): Promise<Response> {
		const auth = c.get("auth");
		const response = await fetchRequestHandler({
			endpoint: "/trpc",
			req: c.req.raw,
			router: appRouter,
			createContext: () => ({
				caller:
					auth === null
						? null
						: { id: auth.principal.id, kind: auth.principal.kind },
				services: createAppServices({
					db: c.get("db"),
					now: options.now,
					joinAttempt: {
						identifier: clientIdentifier(c.req.raw),
						pepper: c.env.RATE_LIMIT_PEPPER,
					},
				}),
			}),
			onError({ error, path }) {
				// Never log procedure input or receipt data. Unexpected failures
				// are the only useful signal here; the formatter already sanitizes
				// what reaches the client.
				if (error.code === "INTERNAL_SERVER_ERROR") {
					console.error(
						"tRPC internal error",
						path ?? "unknown",
						error.cause instanceof Error ? error.cause.name : "unknown",
					);
				}
			},
		});

		// Authenticated GET responses include trip/member data; keep them out of
		// browser and intermediary caches even when the query cache is cleared.
		const headers = new Headers(response.headers);
		headers.set("Cache-Control", "no-store");
		return new Response(response.body, {
			status: response.status,
			headers,
		});
	};
}
