/**
 * Money is always represented as integer cents (see the engineering invariants
 * in AGENTS.md). `Cents` is a branded number so that raw integers cannot be
 * passed around as money by accident.
 */

/** Hard ceiling for a single amount: 9_999_999.99 in minor units. */
export const MAX_AMOUNT_CENTS: Cents = 999_999_999 as Cents;

export const ZERO_CENTS: Cents = 0 as Cents;

/**
 * The only currency the application supports while amounts are two-decimal
 * minor units. Multi-currency is an explicit non-goal for the MVP (ADR-0006).
 */
export const SUPPORTED_CURRENCY_CODE = "EUR" as const;

export type SupportedCurrencyCode = typeof SUPPORTED_CURRENCY_CODE;

export type Cents = number & { readonly __brand: "Cents" };

/**
 * Strips currency noise that receipt scanners and LLMs routinely emit:
 * symbols, ISO codes and spoken currency names.
 */
const CURRENCY_NOISE =
	/(?:[€$£¥₽₹]|\b(?:euros?|dollars?|pounds?|eur|usd|gbp|chf|sek|nok|dkk|jpy|pln|czk|kr)\b)/gi;

/**
 * Receipts frequently glue the code to the amount ("19,99EUR", "12,50kr").
 * `\b` cannot match between a digit and a letter, so insert a separator first.
 */
const DIGIT_LETTER_BOUNDARY = /(\d)([a-z])/gi;

/** Any run of whitespace, including NBSP and narrow NBSP, separates groups. */
const WHITESPACE = /[\s\u00a0\u202f]+/g;

/** Swiss/German grouping separators such as `1'234.50`. */
const GROUPING_APOSTROPHES = /['\u2019]/g;

const AMOUNT_SHAPE = /^\d[\d., ]*$/;

/** One grouping separator character; adjacent separators create empty groups. */
const GROUPING_SEPARATOR = /[., ]/;

const DIGITS = /^\d+$/;

const DECIMAL_SUFFIX = /^\d{1,2}$/;

const GROUPING_SUFFIX = /^\d{3}$/;

export function isCents(value: number): value is Cents {
	return Number.isSafeInteger(value);
}

/**
 * Validates that a number is a safe integer amount of cents.
 * @throws RangeError when the value is fractional or not a safe integer.
 */
export function toCents(value: number): Cents {
	if (!isCents(value)) {
		throw new RangeError(
			`Expected an integer amount of cents, received ${value}`,
		);
	}
	return value as Cents;
}

function invalidAmount(input: string): never {
	throw new RangeError(`Cannot parse amount: ${JSON.stringify(input)}`);
}

/**
 * Validates one already-cleaned integer part and returns its bare digits.
 *
 * When grouping separators are present the first group holds one to three
 * digits and every later group holds exactly three. A leading-zero head such as
 * `0.001` is rejected because the three-digit grouping heuristic would
 * otherwise invent a value for a separator that is more plausibly a decimal
 * point followed by three digits.
 */
function parseIntegerDigits(text: string, input: string): string {
	const [first, ...rest] = text.split(GROUPING_SEPARATOR);

	if (first === undefined || !DIGITS.test(first)) {
		invalidAmount(input);
	}

	if (rest.length === 0) {
		return first;
	}

	if (first.length > 3 || first.startsWith("0")) {
		invalidAmount(input);
	}

	for (const group of rest) {
		if (group.length !== 3 || !DIGITS.test(group)) {
			invalidAmount(input);
		}
	}

	return first + rest.join("");
}

/**
 * Splits the cleaned text into an integer part and an optional fraction.
 *
 * When both `.` and `,` appear, the right-most one is the decimal separator.
 * With a single kind present, one or two trailing digits make it a decimal
 * separator while exactly three trailing digits keep the documented grouping
 * heuristic (the integer validator then accepts or rejects the groups).
 * Everything else — a trailing separator, three or more decimal digits, or an
 * otherwise malformed suffix — is ambiguous and rejected.
 */
function splitDecimal(
	text: string,
	input: string,
): { integerText: string; fractionText: string } | null {
	const hasComma = text.includes(",");
	const hasDot = text.includes(".");

	if (!hasComma && !hasDot) {
		return null;
	}

	if (hasComma && hasDot) {
		const decimalIndex = Math.max(text.lastIndexOf(","), text.lastIndexOf("."));
		const fractionText = text.slice(decimalIndex + 1);

		if (!DECIMAL_SUFFIX.test(fractionText)) {
			invalidAmount(input);
		}

		return { integerText: text.slice(0, decimalIndex), fractionText };
	}

	const separator = hasComma ? "," : ".";
	const decimalIndex = text.lastIndexOf(separator);
	const suffix = text.slice(decimalIndex + 1);

	if (DECIMAL_SUFFIX.test(suffix)) {
		return { integerText: text.slice(0, decimalIndex), fractionText: suffix };
	}

	if (GROUPING_SUFFIX.test(suffix)) {
		// Grouping heuristic: the whole cleaned text is a grouped integer.
		return null;
	}

	invalidAmount(input);
}

/**
 * Parses a human/LLM formatted amount into integer cents.
 *
 * Handles `12.50`, `12,50`, `1.234,56`, `1,234.56`, `€ 1 234,56`, `1'234.50`,
 * `19,99EUR`, `12,50 kr`, leading `+`/`-`, trailing `-` and accounting
 * parentheses (`(12,50)`). Whitespace, including NBSP and narrow NBSP, groups
 * digits like a thousands separator (`1 234,56`).
 *
 * Separators are validated instead of blindly stripped. At most one separator
 * may be decimal (the right-most `.` or `,` when both appear) and it must be
 * followed by one or two digits. Every other separator must form a valid
 * three-digit group. A single separator followed by exactly three digits is
 * still the documented thousands-separator heuristic (`1.234` -> 123400,
 * `1,234` -> 123400), but an invalid head is rejected rather than guessed:
 * `1234.567` has a four-digit first group and `0.001` has an ambiguous
 * leading-zero head. Ambiguous input is otherwise rejected.
 *
 * This is a magnitude parser: currency markers are stripped and no currency is
 * inferred. Callers must establish the currency from an explicit field and
 * reject sources whose currency is unknown or unsupported (ADR-0006).
 *
 * @throws RangeError when the text is not a recognisable amount.
 */
export function parseAmountToCents(input: string): Cents {
	if (typeof input !== "string") {
		throw new TypeError("parseAmountToCents expects a string");
	}

	let text = input.trim();
	if (text.length === 0) {
		throw new RangeError("Cannot parse an empty amount");
	}

	let negative = false;

	if (text.startsWith("(") && text.endsWith(")")) {
		negative = true;
		text = text.slice(1, -1).trim();
	}

	text = text
		.replace(DIGIT_LETTER_BOUNDARY, "$1 $2")
		.replace(CURRENCY_NOISE, "")
		.replace(GROUPING_APOSTROPHES, " ")
		.replace(WHITESPACE, " ")
		.trim();

	if (text.startsWith("-")) {
		negative = !negative;
		text = text.slice(1).trimStart();
	} else if (text.startsWith("+")) {
		text = text.slice(1).trimStart();
	}

	if (text.endsWith("-")) {
		negative = !negative;
		text = text.slice(0, -1).trimEnd();
	}

	if (!AMOUNT_SHAPE.test(text)) {
		invalidAmount(input);
	}

	const decimal = splitDecimal(text, input);
	const integerText = decimal?.integerText ?? text;
	const fractionText = decimal?.fractionText ?? "";
	const integerDigits = parseIntegerDigits(integerText, input);
	const cents = Number(integerDigits + fractionText.padEnd(2, "0"));

	// Avoid leaking `-0` into JSON payloads and formatted output.
	const signed = negative ? -cents : cents;
	return toCents(signed === 0 ? 0 : signed);
}

export interface FormatCentsOptions {
	/** BCP 47 locale, defaults to `en-US`. */
	readonly locale?: string;
	/** ISO 4217 currency code. EUR is the only supported currency (ADR-0006). */
	readonly currency?: SupportedCurrencyCode;
	/** Set to false to render `12.34` without a currency symbol. */
	readonly showCurrency?: boolean;
}

/**
 * Formats cents for display. This is the only place where a floating point
 * decimal currency value exists, and it never leaves the render layer.
 */
export function formatCents(
	cents: Cents,
	options: FormatCentsOptions = {},
): string {
	const {
		locale = "en-US",
		currency = SUPPORTED_CURRENCY_CODE,
		showCurrency = true,
	} = options;
	const amount = cents / 100;

	if (showCurrency) {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency,
		}).format(amount);
	}

	return new Intl.NumberFormat(locale, {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	}).format(amount);
}

export function addCents(left: Cents, right: Cents): Cents {
	return toCents(left + right);
}

export function subtractCents(left: Cents, right: Cents): Cents {
	return toCents(left - right);
}

export function negateCents(value: Cents): Cents {
	return toCents(-value);
}

export function absCents(value: Cents): Cents {
	return toCents(Math.abs(value));
}

export function sumCents(values: readonly Cents[]): Cents {
	let total = 0;
	for (const value of values) {
		total += value;
	}
	return toCents(total);
}
