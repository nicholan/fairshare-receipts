import type { SupportedStorage } from "@supabase/supabase-js";

/**
 * Web Supabase session storage. The local FairShare session is deliberately
 * not stored here: it lives in the API's HttpOnly cookie so page JavaScript
 * cannot read it (ADR-0008).
 *
 * This file is only bundled on web; the native adapter lives in `storage.ts`.
 */
const memory = new Map<string, string>();

export const authStorage: SupportedStorage = {
	isServer: typeof window === "undefined",

	getItem(key) {
		const storage = localStorageOrNull();
		if (storage !== null) {
			try {
				return storage.getItem(key);
			} catch {
				// Fall through to the in-memory fallback.
			}
		}
		return memory.get(key) ?? null;
	},

	setItem(key, value) {
		const storage = localStorageOrNull();
		if (storage !== null) {
			try {
				storage.setItem(key, value);
				return;
			} catch {
				// Privacy mode / quota failures fall back to memory.
			}
		}
		memory.set(key, value);
	},

	removeItem(key) {
		const storage = localStorageOrNull();
		if (storage !== null) {
			try {
				storage.removeItem(key);
			} catch {
				// Ignore and clear the fallback too.
			}
		}
		memory.delete(key);
	},
};

function localStorageOrNull(): Storage | null {
	if (typeof window === "undefined") {
		return null;
	}
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}
