import { JOIN_CODE_ALPHABET, JOIN_CODE_LENGTH } from "@fairshare/shared";

/**
 * Keeps the code field in the unambiguous alphabet while the user types or
 * pastes. The server still validates and normalizes the value independently.
 */
export function normalizeJoinCodeDraft(value: string): string {
	return value
		.toUpperCase()
		.split("")
		.filter((character) => JOIN_CODE_ALPHABET.includes(character))
		.join("")
		.slice(0, JOIN_CODE_LENGTH);
}

export function isCompleteJoinCode(value: string): boolean {
	return value.length === JOIN_CODE_LENGTH;
}
