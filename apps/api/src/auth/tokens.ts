const TOKEN_BYTES = 32;
const BASE64URL_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * 256-bit opaque session token, base64url encoded. The raw value is returned
 * to the client once; only its SHA-256 hash is stored (ADR-0007).
 */
export function generateSessionToken(): string {
	const bytes = new Uint8Array(TOKEN_BYTES);
	crypto.getRandomValues(bytes);
	return base64UrlEncode(bytes);
}

export async function hashSessionToken(token: string): Promise<string> {
	return sha256Hex(token);
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return toHex(new Uint8Array(digest));
}

/**
 * Keyed hash for pseudonymous rate-limit identifiers. A server-side pepper
 * prevents the small IPv4 space from being reversed by enumeration.
 */
export async function hmacSha256Hex(
	secret: string,
	value: string,
): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
	return toHex(new Uint8Array(digest));
}

function toHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex;
}

function base64UrlEncode(bytes: Uint8Array): string {
	let output = "";
	for (let index = 0; index < bytes.length; index += 3) {
		const first = bytes[index] ?? 0;
		const second = bytes[index + 1];
		const third = bytes[index + 2];

		output += BASE64URL_ALPHABET[first >> 2] ?? "";
		output +=
			BASE64URL_ALPHABET[((first & 0b11) << 4) | ((second ?? 0) >> 4)] ?? "";
		if (second !== undefined) {
			output +=
				BASE64URL_ALPHABET[((second & 0b1111) << 2) | ((third ?? 0) >> 6)] ??
				"";
		}
		if (third !== undefined) {
			output += BASE64URL_ALPHABET[third & 0b111111] ?? "";
		}
	}
	return output;
}
