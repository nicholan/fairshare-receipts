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

/**
 * Chunks on code-point boundaries so a UTF-8 character is never split across
 * SecureStore entries. The output joined in order is byte-identical to input.
 */
export function splitUtf8(value: string, maxBytes: number): readonly string[] {
	if (maxBytes < 4) {
		throw new Error("maxBytes must leave room for one UTF-8 code point");
	}

	const chunks: string[] = [];
	let current = "";
	let currentBytes = 0;

	for (const character of value) {
		const characterBytes = utf8CodePointLength(character.codePointAt(0) ?? 0);
		if (currentBytes + characterBytes > maxBytes && current !== "") {
			chunks.push(current);
			current = "";
			currentBytes = 0;
		}
		current += character;
		currentBytes += characterBytes;
	}

	if (current !== "" || chunks.length === 0) {
		chunks.push(current);
	}
	return chunks;
}
