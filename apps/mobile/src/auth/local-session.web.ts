/**
 * Web has no JavaScript-readable local session: the API keeps it in the
 * HttpOnly `__Host-fairshare_session` cookie. These functions exist so the auth
 * code can use one interface on both platforms.
 */
export async function readLocalSessionToken(): Promise<string | null> {
	return null;
}

export async function writeLocalSessionToken(_token: string): Promise<void> {
	// The Set-Cookie response from /auth/exchange is authoritative.
}

export async function clearLocalSessionToken(): Promise<void> {
	// /auth/logout clears the cookie; there is nothing readable to remove here.
}
