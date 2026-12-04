import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getAuthConfig } from "./config";
import { authStorage } from "./storage";
import { ensureWebCrypto } from "./webcrypto";

let client: SupabaseClient | null = null;

/**
 * Creates the Supabase client lazily so a missing env value produces a
 * readable configuration error in the UI instead of a module-load crash.
 *
 * PKCE matches ADR-0007's authorization-code requirement. URL session
 * detection is disabled on every platform: the `/auth/callback` route (or the
 * native browser result) exchanges the code explicitly, which avoids
 * double-consuming a one-time code during web hydration.
 */
export function getSupabaseClient(): SupabaseClient {
	if (client !== null) {
		return client;
	}

	ensureWebCrypto();
	const config = getAuthConfig();
	client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
		auth: {
			storage: authStorage,
			autoRefreshToken: true,
			persistSession: true,
			detectSessionInUrl: false,
			flowType: "pkce",
		},
	});
	return client;
}
