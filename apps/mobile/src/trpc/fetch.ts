import { getAuthConfig } from "../auth/config";

/** The credential-aware fetch exposed by `AuthProvider`. */
export type AuthorizedFetch = (
	path: string,
	init?: RequestInit,
) => Promise<Response>;

/**
 * Converts a tRPC-generated absolute URL into a path relative to the configured
 * API base. The existing local-session wrapper accepts only same-origin paths,
 * so this is where absolute links meet it without weakening that guard.
 *
 * @throws Error for a different origin, userinfo, a non-http(s) URL, or a path
 * outside the configured API base and `/trpc/`.
 */
export function toApiPath(url: string, apiUrl: string): string {
	const target = new URL(url);
	const base = new URL(apiUrl);

	if (target.protocol !== "http:" && target.protocol !== "https:") {
		throw new Error("tRPC request must use http(s)");
	}
	if (target.origin !== base.origin) {
		throw new Error("tRPC request origin does not match the API origin");
	}
	if (target.username !== "" || target.password !== "") {
		throw new Error("tRPC request must not contain credentials");
	}

	const basePath = base.pathname.replace(/\/+$/, "");
	if (basePath !== "" && !target.pathname.startsWith(`${basePath}/`)) {
		throw new Error("tRPC request is outside the configured API base path");
	}
	const relative = target.pathname.slice(basePath.length);
	if (!relative.startsWith("/trpc/")) {
		throw new Error("tRPC request path must start with /trpc/");
	}

	return `${relative}${target.search}`;
}

/**
 * tRPC's `httpLink` passes an absolute URL; `fetchWithLocalSession` expects a
 * relative path. This adapter validates and converts, then delegates all
 * cookie/bearer/401 behavior to the existing wrapper.
 */
export function createTrpcFetch(
	getAuthorizedFetch: () => AuthorizedFetch,
	apiUrl: string = getAuthConfig().apiUrl,
) {
	return async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const raw =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: null;
		if (raw === null) {
			throw new Error("tRPC fetch adapter expects a string URL");
		}
		return getAuthorizedFetch()(toApiPath(raw, apiUrl), init);
	};
}
