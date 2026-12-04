import * as Crypto from "expo-crypto";

/**
 * React Native does not provide WebCrypto or TextEncoder. `@supabase/auth-js`
 * falls back to a `plain` PKCE challenge (and a non-cryptographic verifier)
 * when they are missing, so native installs the small subset Supabase needs:
 * secure random fills, SHA-256 digests, UTF-8 encoding, and base64 encoding.
 *
 * This is native-only. Bundlers resolve `webcrypto.web.ts` on web, where the
 * browser already provides the real APIs.
 */
type RandomFillTarget = Uint8Array | Uint16Array | Uint32Array | Int8Array;

interface NativeCrypto {
	getRandomValues?: <T extends RandomFillTarget>(array: T) => T;
	subtle?: {
		digest: (
			algorithm: string | { readonly name: string },
			data: BufferSource,
		) => Promise<ArrayBuffer>;
	};
}

interface CryptoGlobal {
	crypto?: NativeCrypto;
	TextEncoder?: unknown;
	btoa?: unknown;
}

export function ensureWebCrypto(): void {
	const globals = globalThis as unknown as CryptoGlobal;
	const existing = globals.crypto;
	const needsRandom = typeof existing?.getRandomValues !== "function";
	const needsDigest = typeof existing?.subtle?.digest !== "function";

	if (needsRandom || needsDigest) {
		Object.defineProperty(globals, "crypto", {
			configurable: true,
			value: {
				...existing,
				getRandomValues: existing?.getRandomValues ?? nativeGetRandomValues,
				subtle: {
					...existing?.subtle,
					digest: existing?.subtle?.digest ?? nativeDigest,
				},
			} satisfies NativeCrypto,
		});
	}

	if (typeof globals.TextEncoder === "undefined") {
		Object.defineProperty(globals, "TextEncoder", {
			configurable: true,
			value: NativeTextEncoder,
		});
	}

	if (typeof globals.btoa === "undefined") {
		Object.defineProperty(globals, "btoa", {
			configurable: true,
			value: nativeBtoa,
		});
	}
}

function nativeGetRandomValues<T extends RandomFillTarget>(array: T): T {
	// expo-crypto supports integer typed arrays and enforces its own bounds.
	return Crypto.getRandomValues(array);
}

async function nativeDigest(
	algorithm: string | { readonly name: string },
	data: BufferSource,
): Promise<ArrayBuffer> {
	const name = typeof algorithm === "string" ? algorithm : algorithm.name;
	if (name.toUpperCase() !== "SHA-256") {
		throw new Error(`Unsupported digest algorithm in native polyfill: ${name}`);
	}
	return Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data);
}

class NativeTextEncoder {
	readonly encoding = "utf-8";

	encode(input = ""): Uint8Array {
		return encodeUtf8(input);
	}
}

function encodeUtf8(value: string): Uint8Array {
	const bytes: number[] = [];
	for (const character of value) {
		const codePoint = character.codePointAt(0) ?? 0;
		if (codePoint <= 0x7f) {
			bytes.push(codePoint);
		} else if (codePoint <= 0x7ff) {
			bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
		} else if (codePoint <= 0xffff) {
			bytes.push(
				0xe0 | (codePoint >> 12),
				0x80 | ((codePoint >> 6) & 0x3f),
				0x80 | (codePoint & 0x3f),
			);
		} else {
			bytes.push(
				0xf0 | (codePoint >> 18),
				0x80 | ((codePoint >> 12) & 0x3f),
				0x80 | ((codePoint >> 6) & 0x3f),
				0x80 | (codePoint & 0x3f),
			);
		}
	}
	return new Uint8Array(bytes);
}

const BASE64_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** `btoa` over a binary string (the form auth-js passes to the PKCE challenge). */
function nativeBtoa(value: string): string {
	let output = "";
	for (let index = 0; index < value.length; index += 3) {
		const first = value.charCodeAt(index);
		const second = value.charCodeAt(index + 1);
		const third = value.charCodeAt(index + 2);
		const hasSecond = !Number.isNaN(second);
		const hasThird = !Number.isNaN(third);

		output += BASE64_ALPHABET[first >> 2] ?? "";
		output +=
			BASE64_ALPHABET[((first & 0b11) << 4) | ((second || 0) >> 4)] ?? "";
		output += hasSecond
			? (BASE64_ALPHABET[((second & 0b1111) << 2) | ((third || 0) >> 6)] ?? "")
			: "=";
		output += hasThird ? (BASE64_ALPHABET[third & 0b111111] ?? "") : "=";
	}
	return output;
}
