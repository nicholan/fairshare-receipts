import { usePathname, useRouter } from "expo-router";
import { useEffect } from "react";

import { useAuth } from "@/auth/auth-context";
import { isPublicAuthPath } from "@/auth/public-paths";

/**
 * Sends signed-out deep links back to the front page. The tab navigator also
 * hides its bar when signed out, so this is the guard for direct links and for
 * a session that expires while a protected screen is open.
 */
export function SignedOutRouteGuard() {
	const { status } = useAuth();
	const pathname = usePathname();
	const router = useRouter();

	useEffect(() => {
		if (status !== "signed_out") {
			return;
		}
		if (isPublicAuthPath(pathname)) {
			return;
		}
		router.replace("/");
	}, [pathname, router, status]);

	return null;
}
