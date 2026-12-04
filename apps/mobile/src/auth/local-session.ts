import * as SecureStore from "expo-secure-store";

import { ApiClientError } from "./errors";

/**
 * The local FairShare session token (not the Supabase token). It is a 256-bit
 * opaque value from the API, short enough to fit in one SecureStore entry.
 * Web does not use this file: the API sets an HttpOnly cookie instead.
 */
const LOCAL_SESSION_KEY = "fairshare_local_session";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;

export async function readLocalSessionToken(): Promise<string | null> {
	let value: string | null;
	try {
		value = await SecureStore.getItemAsync(LOCAL_SESSION_KEY);
	} catch (error) {
		throw new ApiClientError("local_storage", {
			message: "Secure storage read failed",
			userMessage:
				"Could not read the saved session from this device. Try restarting the app.",
			cause: error,
		});
	}

	if (value === null || !TOKEN_PATTERN.test(value)) {
		return null;
	}
	return value;
}

export async function writeLocalSessionToken(token: string): Promise<void> {
	if (!TOKEN_PATTERN.test(token)) {
		throw new ApiClientError("local_storage", {
			message: "Refusing to store a malformed local session token",
			userMessage: "The API returned an invalid session. Please try again.",
		});
	}

	try {
		await SecureStore.setItemAsync(LOCAL_SESSION_KEY, token);
	} catch (error) {
		throw new ApiClientError("local_storage", {
			message: "Secure storage write failed",
			userMessage:
				"Could not store the session securely on this device. Please try again.",
			cause: error,
		});
	}
}

export async function clearLocalSessionToken(): Promise<void> {
	try {
		await SecureStore.deleteItemAsync(LOCAL_SESSION_KEY);
	} catch {
		// A missing or invalidated key is already a signed-out state.
	}
}
