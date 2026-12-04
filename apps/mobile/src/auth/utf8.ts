/**
 * UTF-8 helpers for the two size-sensitive places in the client: SecureStore
 * chunks (native keychain payload limits) and the 16 KiB `/auth/exchange`
 * request cap. JavaScript string length counts UTF-16 units, not bytes.
 */
export function utf8ByteLength(value: string): number {
	let bytes = 0;
	for (const character of value) {
		bytes += utf8CodePointLength(character.codePointAt(0) ?? 0);
	}
	return bytes;
}

export function utf8CodePointLength(codePoint: number): number {
	if (codePoint <= 0x7f) {
		return 1;
	}
	if (codePoint <= 0x7ff) {
		return 2;
	}
	if (codePoint <= 0xffff) {
		return 3;
	}
	return 4;
}
