import * as v from "valibot";

import {
	type Cents,
	MAX_AMOUNT_CENTS,
	SUPPORTED_CURRENCY_CODE,
} from "../money";

/** Integer cents, bounded to a realistic receipt amount. Output is branded. */
export const centsSchema = v.pipe(
	v.number(),
	v.integer("Amount must be an integer number of cents"),
	v.minValue(0, "Amount cannot be negative"),
	v.maxValue(MAX_AMOUNT_CENTS, "Amount is unrealistically large"),
	v.transform((value) => value as Cents),
);

/**
 * Signed integer cents for a reconciliation difference or receipt extras.
 * A discount can make extras negative, and `declared - computed` can be
 * negative, so these values cannot use the non-negative `centsSchema`.
 */
export const signedCentsSchema = v.pipe(
	v.number(),
	v.integer("Amount must be an integer number of cents"),
	v.minValue(-MAX_AMOUNT_CENTS, "Amount is unrealistically small"),
	v.maxValue(MAX_AMOUNT_CENTS, "Amount is unrealistically large"),
	v.transform((value) => value as Cents),
);

/**
 * ISO 4217 currency code. EUR is the only supported currency until
 * multi-currency and minor-unit handling are designed (ADR-0006). Currency is
 * always explicit: there is no implicit default to guess from.
 */
export const currencyCodeSchema = v.literal(
	SUPPORTED_CURRENCY_CODE,
	"Only EUR is supported; multi-currency is not implemented yet",
);

export const idSchema = v.pipe(
	v.string(),
	v.minLength(1, "Id is required"),
	v.maxLength(64, "Id is too long"),
);

/** ISO 8601 timestamp, as serialized by `Date#toISOString()`. */
export const isoTimestampSchema = v.pipe(v.string(), v.isoTimestamp());

export const displayNameSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "Name is required"),
	v.maxLength(40, "Name is too long"),
);

/** Unambiguous alphabet for join codes: no 0/O or 1/I. */
export const JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const JOIN_CODE_LENGTH = 6;

export const JOIN_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/**
 * Personal member invites use the same short, unambiguous alphabet as join
 * codes. They are single-use, short-lived (10 minutes), and rate-limited to
 * keep the six-character space sufficient against online guessing.
 */
export const MEMBER_INVITE_CODE_LENGTH = 6;

export const MEMBER_INVITE_CODE_REGEX =
	/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

export const joinCodeSchema = v.pipe(
	v.string(),
	v.regex(
		JOIN_CODE_REGEX,
		"Join code must be 6 unambiguous uppercase characters",
	),
);

/**
 * Minimal Web Crypto surface the join-code generator needs. Declaring it here
 * keeps `packages/shared` free of DOM or Node ambient types (the API workspace
 * type-checks these sources without the DOM lib).
 */
interface WebCryptoSource {
	getRandomValues(array: Uint32Array): Uint32Array;
}

function getWebCrypto(): WebCryptoSource | undefined {
	const globalScope = globalThis as typeof globalThis & {
		readonly crypto?: WebCryptoSource;
	};
	const candidate = globalScope.crypto;

	if (
		candidate === undefined ||
		typeof candidate.getRandomValues !== "function"
	) {
		return undefined;
	}

	return candidate;
}

/**
 * Generates a join code from Web Crypto. `crypto.getRandomValues` is available
 * in Bun, Workers and browsers; if it is missing we fail closed rather than
 * silently downgrade to `Math.random`.
 *
 * A 32-bit value modulo the 32-character alphabet is unbiased because 32
 * evenly divides 2^32.
 */
function secureCode(length: number): string {
	const cryptoApi = getWebCrypto();

	if (cryptoApi === undefined) {
		throw new Error(
			"Cannot generate a code: Web Crypto (crypto.getRandomValues) is unavailable",
		);
	}

	const values = new Uint32Array(length);
	cryptoApi.getRandomValues(values);

	let code = "";
	for (const value of values) {
		code += JOIN_CODE_ALPHABET[value % JOIN_CODE_ALPHABET.length] ?? "A";
	}
	return code;
}

/**
 * Generates a join code.
 *
 * The default path uses Web Crypto (`crypto.getRandomValues`) and throws when
 * it is unavailable; it never falls back to `Math.random`. `random` is
 * injectable for tests and is trusted to return a value in `[0, 1)`. An
 * out-of-range value keeps the existing fallback of the first alphabet
 * character instead of producing `undefined`.
 */
function createCode(
	random: (() => number) | undefined,
	length: number,
): string {
	if (random === undefined) {
		return secureCode(length);
	}

	let code = "";
	for (let index = 0; index < length; index += 1) {
		const position = Math.floor(random() * JOIN_CODE_ALPHABET.length);
		code += JOIN_CODE_ALPHABET[position] ?? "A";
	}
	return code;
}

export function createJoinCode(random?: () => number): string {
	return createCode(random, JOIN_CODE_LENGTH);
}

/** Single-use personal member invite code (12 unambiguous characters). */
export function createMemberInviteCode(random?: () => number): string {
	return createCode(random, MEMBER_INVITE_CODE_LENGTH);
}
