import {
	absCents,
	type Cents,
	parseAmountToCents,
	sumCents,
	toCents,
	ZERO_CENTS,
} from "../money";
import type { OcrObservationSet } from "../schemas/ocr";
import {
	MAX_ITEM_DESCRIPTION_LENGTH,
	MAX_RECEIPT_ITEMS,
	MAX_RECEIPT_MERCHANT_LENGTH,
	reconcileReceiptAmounts,
} from "../schemas/receipt";
import {
	MAX_REVIEW_ISSUES,
	type ReceiptReviewDraft,
	type ReceiptReviewIssue,
	type ReceiptReviewIssueCode,
	type ReceiptReviewIssueField,
} from "../schemas/review";
import { reconstructOcrLines } from "./lines";

const CURRENCY_SOURCE = String.raw`(?:€|EUR|EURO|USD|GBP|SEK|NOK|DKK|CHF|JPY|CNY|RMB|PLN|CZK|HUF|RON|BGN|HRK|ISK|TRY|RUB|UAH|INR|KRW|SGD|HKD|NZD|ZAR|BRL|MXN|ARS|CLP|COP|PEN|CAD|AUD|¥|\$|£)`;

const AMOUNT_SOURCE = String.raw`[+-]?\(?(?:\d{1,3}(?:[.,'’ \u00A0\u202F]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\)?[+-]?`;

const TRAILING_AMOUNT_REGEX = new RegExp(
	String.raw`(?:^|\s)(${CURRENCY_SOURCE}?\s*${AMOUNT_SOURCE}\s*${CURRENCY_SOURCE}?)$`,
	"i",
);

const CURRENCY_MARKER_REGEX = new RegExp(CURRENCY_SOURCE, "i");
const EUR_EVIDENCE_REGEX = /(?:€|\bEUR\b|\bEURO\b)/i;
const UNSUPPORTED_CURRENCY_REGEX =
	/(?:\b(?:USD|GBP|SEK|NOK|DKK|CHF|JPY|CNY|RMB|PLN|CZK|HUF|RON|BGN|HRK|ISK|TRY|RUB|UAH|INR|KRW|SGD|HKD|NZD|ZAR|BRL|MXN|ARS|CLP|COP|PEN|CAD|AUD)\b|[$£¥₹₽₩₺₴₦₱฿₫₪₡₲₵₸]|\bkr\b)/i;

const ISO_DATE_REGEX = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const DOT_DATE_REGEX = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g;
const SLASH_DATE_REGEX = /\b(\d{1,2})\/\d{1,2}\/\d{2,4}\b/g;

type LabelKind = "subtotal" | "total" | "tax" | "tip" | "service" | "discount";

interface LabelPhrase {
	readonly kind: LabelKind;
	readonly phrase: string;
}

const LABEL_PHRASE_DEFINITIONS = [
	{ kind: "subtotal", phrase: "SUB TOTAL" },
	{ kind: "subtotal", phrase: "SUBTOTAL" },
	{ kind: "subtotal", phrase: "VALISUMMA" },
	{ kind: "subtotal", phrase: "DELSUMMA" },
	{ kind: "subtotal", phrase: "DELTOTAL" },
	{ kind: "subtotal", phrase: "ITEMS" },
	{ kind: "subtotal", phrase: "TUOTTEET" },
	{ kind: "subtotal", phrase: "ARTIKLAR" },
	{ kind: "total", phrase: "GRAND TOTAL" },
	{ kind: "total", phrase: "AMOUNT DUE" },
	{ kind: "total", phrase: "BALANCE DUE" },
	{ kind: "total", phrase: "TOTAL DUE" },
	{ kind: "total", phrase: "TOTAL" },
	{ kind: "total", phrase: "YHTEENSA" },
	{ kind: "total", phrase: "LOPPUSUMMA" },
	{ kind: "total", phrase: "SUMMA" },
	{ kind: "total", phrase: "TOTALT" },
	{ kind: "total", phrase: "ATT BETALA" },
	{ kind: "total", phrase: "SLUTSUMMA" },
	{ kind: "tax", phrase: "ARVONLISAVERO" },
	{ kind: "tax", phrase: "SALES TAX" },
	{ kind: "tax", phrase: "VAT" },
	{ kind: "tax", phrase: "TAX" },
	{ kind: "tax", phrase: "ALV" },
	{ kind: "tax", phrase: "MOMS" },
	{ kind: "tip", phrase: "GRATUITY" },
	{ kind: "tip", phrase: "JUOMARAHA" },
	{ kind: "tip", phrase: "DRICKSPENGAR" },
	{ kind: "tip", phrase: "TIP" },
	{ kind: "service", phrase: "SERVICE CHARGE" },
	{ kind: "service", phrase: "SERVICE FEE" },
	{ kind: "service", phrase: "PALVELUMAKSU" },
	{ kind: "service", phrase: "SERVICE" },
	{ kind: "discount", phrase: "DISCOUNT" },
	{ kind: "discount", phrase: "ALENNUS" },
	{ kind: "discount", phrase: "RABATT" },
] satisfies readonly LabelPhrase[];

const LABEL_PHRASES = [...LABEL_PHRASE_DEFINITIONS].sort(
	(left, right) => right.phrase.length - left.phrase.length,
);

const LABEL_RESIDUAL_WORDS = new Set([
	"EUR",
	"EURO",
	"USD",
	"GBP",
	"SEK",
	"NOK",
	"DKK",
	"CHF",
	"JPY",
	"CNY",
	"RMB",
	"PLN",
	"CZK",
	"HUF",
	"RON",
	"BGN",
	"HRK",
	"ISK",
	"TRY",
	"RUB",
	"UAH",
	"INR",
	"KRW",
	"SGD",
	"HKD",
	"NZD",
	"ZAR",
	"BRL",
	"MXN",
	"ARS",
	"CLP",
	"COP",
	"PEN",
	"CAD",
	"AUD",
	"INCL",
	"INCLUDED",
	"INC",
	"WITH",
	"VAT",
	"TAX",
	"ALV",
	"MOMS",
	"SIS",
	"OF",
]);

const GENERIC_HEADER_KEYS = new Set([
	"RECEIPT",
	"RECEIPT COPY",
	"CUSTOMER COPY",
	"TAX INVOICE",
	"KUITTI",
	"KVITTO",
]);

interface AmountMatch {
	readonly amountCents: Cents;
	readonly amountText: string;
	readonly description: string;
	readonly hasDecimalOrCurrency: boolean;
}

interface ItemInternal {
	readonly description: string;
	readonly quantity: number | null;
	readonly unitPriceCents: Cents | null;
	readonly totalCents: Cents;
}

type ItemParseResult =
	| {
			readonly kind: "item";
			readonly item: ItemInternal;
			readonly unitPriceMissing: boolean;
	  }
	| { readonly kind: "ambiguous" }
	| null;

type DateScanResult =
	| { readonly kind: "none" }
	| { readonly kind: "date"; readonly date: string }
	| { readonly kind: "ambiguous" };

interface DatesDetected {
	readonly scan: DateScanResult;
	readonly lineIndices: ReadonlySet<number>;
}

function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function hasLetter(text: string): boolean {
	return /\p{L}/u.test(text);
}

function normalizeKey(text: string): string {
	const ascii = text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toUpperCase()
		.replace(/(\d)([A-Z])/g, "$1 $2")
		.replace(/([A-Z])(\d)/g, "$1 $2");
	return ascii.replace(/[^A-Z0-9]+/g, " ").trim();
}

function residualIsAllowed(residual: string): boolean {
	if (residual.length === 0) {
		return true;
	}
	return residual
		.split(" ")
		.filter((token) => token.length > 0)
		.every((token) => /^\d+$/.test(token) || LABEL_RESIDUAL_WORDS.has(token));
}

function matchLabel(text: string): LabelKind | null {
	const key = normalizeKey(text);
	for (const { kind, phrase } of LABEL_PHRASES) {
		if (key !== phrase && !key.startsWith(`${phrase} `)) {
			continue;
		}
		const residual = key.slice(phrase.length).trim();
		if (residualIsAllowed(residual)) {
			return kind;
		}
	}
	return null;
}

function extractTrailingAmount(text: string): AmountMatch | null {
	const collapsed = collapseWhitespace(text);
	const match = TRAILING_AMOUNT_REGEX.exec(collapsed);
	if (match === null) {
		return null;
	}
	const amountText = match[1];
	if (amountText === undefined) {
		return null;
	}

	let amountCents: Cents;
	try {
		amountCents = parseAmountToCents(amountText);
	} catch {
		return null;
	}

	return {
		amountCents,
		amountText,
		description: collapsed.slice(0, match.index).trim(),
		hasDecimalOrCurrency:
			/[.,]/.test(amountText) || CURRENCY_MARKER_REGEX.test(amountText),
	};
}

function daysInMonth(year: number, month: number): number {
	switch (month) {
		case 2:
			return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
		case 4:
		case 6:
		case 9:
		case 11:
			return 30;
		default:
			return 31;
	}
}

function validIsoDate(year: number, month: number, day: number): string | null {
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day) ||
		year < 1900 ||
		year > 2100 ||
		month < 1 ||
		month > 12 ||
		day < 1 ||
		day > daysInMonth(year, month)
	) {
		return null;
	}
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function detectDates(lines: readonly string[]): DatesDetected {
	const dates = new Set<string>();
	const lineIndices = new Set<number>();
	let ambiguous = false;

	lines.forEach((line, index) => {
		let foundOnLine = false;

		for (const match of line.matchAll(ISO_DATE_REGEX)) {
			foundOnLine = true;
			const year = Number(match[1]);
			const month = Number(match[2]);
			const day = Number(match[3]);
			const iso = validIsoDate(year, month, day);
			if (iso === null) {
				ambiguous = true;
			} else {
				dates.add(iso);
			}
		}
		for (const match of line.matchAll(DOT_DATE_REGEX)) {
			foundOnLine = true;
			const day = Number(match[1]);
			const month = Number(match[2]);
			const year = Number(match[3]);
			const iso = validIsoDate(year, month, day);
			if (iso === null) {
				ambiguous = true;
			} else {
				dates.add(iso);
			}
		}
		for (const _match of line.matchAll(SLASH_DATE_REGEX)) {
			foundOnLine = true;
			ambiguous = true;
		}

		if (foundOnLine) {
			lineIndices.add(index);
		}
	});

	const values = [...dates];
	if (ambiguous || values.length > 1) {
		return { scan: { kind: "ambiguous" }, lineIndices };
	}
	const date = values[0];
	return date === undefined
		? { scan: { kind: "none" }, lineIndices }
		: { scan: { kind: "date", date }, lineIndices };
}

function parseItemLine(amount: AmountMatch): ItemParseResult {
	const rawDescription = collapseWhitespace(amount.description);
	if (rawDescription.length === 0 || !hasLetter(rawDescription)) {
		return null;
	}
	if (amount.amountCents < 0) {
		return { kind: "ambiguous" };
	}

	let description = rawDescription;
	let quantity = 1;
	let quantityWasExplicit = false;

	const quantityMatch = /^(\d+(?:[.,]\d+)?)\s*[x×]\s+(.+)$/i.exec(
		rawDescription,
	);
	if (quantityMatch !== null) {
		const quantityText = quantityMatch[1];
		const remainder = quantityMatch[2];
		if (quantityText === undefined || remainder === undefined) {
			return { kind: "ambiguous" };
		}
		const parsedQuantity = Number(quantityText.replace(",", "."));
		if (
			!Number.isFinite(parsedQuantity) ||
			parsedQuantity <= 0 ||
			parsedQuantity > 999
		) {
			return { kind: "ambiguous" };
		}
		quantity = parsedQuantity;
		description = collapseWhitespace(remainder);
		quantityWasExplicit = true;
		if (description.length === 0 || !hasLetter(description)) {
			return { kind: "ambiguous" };
		}
	}

	if (description.length > MAX_ITEM_DESCRIPTION_LENGTH) {
		return { kind: "ambiguous" };
	}

	let unitPriceCents: Cents | null;
	let unitPriceMissing = false;
	if (
		quantityWasExplicit &&
		Number.isInteger(quantity) &&
		amount.amountCents % quantity === 0
	) {
		unitPriceCents = toCents(amount.amountCents / quantity);
	} else if (quantityWasExplicit) {
		unitPriceCents = null;
		unitPriceMissing = true;
	} else {
		unitPriceCents = amount.amountCents;
	}

	return {
		kind: "item",
		item: {
			description,
			quantity,
			unitPriceCents,
			totalCents: amount.amountCents,
		},
		unitPriceMissing,
	};
}

function fieldForExtra(
	kind: "tax" | "tip" | "service" | "discount",
): ReceiptReviewIssueField {
	switch (kind) {
		case "tax":
			return "taxCents";
		case "tip":
			return "tipCents";
		case "service":
			return "serviceChargeCents";
		case "discount":
			return "discountCents";
	}
}

/**
 * Deterministic parser for common single-column receipts. It never invents
 * missing fields, never converts currencies, and returns review issues rather
 * than making a partial candidate look complete.
 */
export function parseReceiptObservations(
	observation: OcrObservationSet,
): ReceiptReviewDraft {
	const issues: ReceiptReviewIssue[] = [];
	const issueKeys = new Set<string>();

	function addIssue(
		code: ReceiptReviewIssueCode,
		field?: ReceiptReviewIssueField,
		itemIndex?: number,
	): void {
		if (issues.length >= MAX_REVIEW_ISSUES) {
			return;
		}
		const key = `${code}:${field ?? ""}:${itemIndex ?? ""}`;
		if (issueKeys.has(key)) {
			return;
		}
		issueKeys.add(key);
		issues.push({
			code,
			...(field === undefined ? {} : { field }),
			...(itemIndex === undefined ? {} : { itemIndex }),
		});
	}

	const reconstructed = reconstructOcrLines(observation);
	if (reconstructed.missingGeometry) {
		addIssue("missing_geometry");
	}
	const lines = reconstructed.lines.map((line) => line.text);

	const dateScan = detectDates(lines);
	let purchasedAt: string | null = null;
	if (dateScan.scan.kind === "ambiguous") {
		addIssue("ambiguous_date", "purchasedAt");
	} else if (dateScan.scan.kind === "date") {
		purchasedAt = dateScan.scan.date;
	}

	const evidenceText = `${observation.text}\n${lines.join("\n")}`;
	let currency: "EUR" | null = null;
	if (UNSUPPORTED_CURRENCY_REGEX.test(evidenceText)) {
		addIssue("unsupported_currency", "currency");
	} else if (EUR_EVIDENCE_REGEX.test(evidenceText)) {
		currency = "EUR";
	} else {
		addIssue("currency_not_found", "currency");
	}

	const consumed = new Set<number>();
	const items: ItemInternal[] = [];
	const totalValues: Cents[] = [];
	const taxValues: Cents[] = [];
	const tipValues: Cents[] = [];
	const serviceValues: Cents[] = [];
	const discountValues: Cents[] = [];

	for (let index = 0; index < lines.length; index += 1) {
		const rawLine = lines[index];
		if (rawLine === undefined) {
			continue;
		}
		const line = collapseWhitespace(rawLine);
		if (line.length === 0) {
			continue;
		}

		const label = matchLabel(line);
		if (label !== null) {
			consumed.add(index);
			const amount = extractTrailingAmount(line);
			if (amount === null) {
				continue;
			}

			if (label === "total") {
				if (amount.amountCents < 0) {
					addIssue("ambiguous_total", "totalCents");
				} else {
					totalValues.push(amount.amountCents);
				}
			} else if (label === "subtotal") {
				// The parsed draft has no subtotal field; consume it so it is not
				// mistaken for an item.
			} else {
				const field = fieldForExtra(label);
				if (amount.amountCents < 0) {
					if (label === "discount") {
						discountValues.push(absCents(amount.amountCents));
					} else {
						addIssue("ambiguous_amount", field);
					}
				} else if (label === "tax") {
					taxValues.push(amount.amountCents);
				} else if (label === "tip") {
					tipValues.push(amount.amountCents);
				} else if (label === "service") {
					serviceValues.push(amount.amountCents);
				} else {
					discountValues.push(amount.amountCents);
				}
			}
			continue;
		}

		if (dateScan.lineIndices.has(index)) {
			consumed.add(index);
			continue;
		}

		const amount = extractTrailingAmount(line);
		if (amount === null || !amount.hasDecimalOrCurrency) {
			continue;
		}

		const parsedItem = parseItemLine(amount);
		if (parsedItem === null) {
			continue;
		}
		consumed.add(index);

		if (parsedItem.kind === "ambiguous") {
			addIssue("ambiguous_item", "items");
			continue;
		}
		if (items.length >= MAX_RECEIPT_ITEMS) {
			addIssue("ambiguous_item", "items");
			continue;
		}
		const itemIndex = items.length;
		items.push(parsedItem.item);
		if (parsedItem.unitPriceMissing) {
			addIssue("item_unit_price_missing", "items", itemIndex);
		}
	}

	let totalCents: Cents | null = null;
	const uniqueTotals = [...new Set(totalValues)];
	if (uniqueTotals.length === 0) {
		addIssue("missing_total", "totalCents");
	} else if (uniqueTotals.length > 1) {
		addIssue("ambiguous_total", "totalCents");
	} else {
		const only = uniqueTotals[0];
		if (only !== undefined) {
			totalCents = only;
		}
	}

	if (items.length === 0) {
		addIssue("missing_items", "items");
	}

	const taxCents = taxValues.length > 0 ? sumCents(taxValues) : null;
	const tipCents = tipValues.length > 0 ? sumCents(tipValues) : null;
	const serviceChargeCents =
		serviceValues.length > 0 ? sumCents(serviceValues) : null;
	const discountCents =
		discountValues.length > 0 ? sumCents(discountValues) : null;

	let merchant: string | null = null;
	for (let index = 0; index < lines.length; index += 1) {
		if (consumed.has(index)) {
			continue;
		}
		const text = collapseWhitespace(lines[index] ?? "");
		if (
			text.length === 0 ||
			text.length > MAX_RECEIPT_MERCHANT_LENGTH ||
			!hasLetter(text)
		) {
			continue;
		}
		if (GENERIC_HEADER_KEYS.has(normalizeKey(text))) {
			continue;
		}
		merchant = text;
		break;
	}

	if (totalCents !== null && items.length > 0) {
		const reconciliation = reconcileReceiptAmounts({
			items: items.map((item) => ({ totalCents: item.totalCents })),
			taxCents: taxCents ?? ZERO_CENTS,
			tipCents: tipCents ?? ZERO_CENTS,
			serviceChargeCents: serviceChargeCents ?? ZERO_CENTS,
			discountCents: discountCents ?? ZERO_CENTS,
			totalCents,
		});
		if (!reconciliation.reconciles) {
			addIssue("reconciliation_mismatch", "totalCents");
		}
	}

	return {
		merchant,
		purchasedAt,
		currency,
		items,
		taxCents,
		tipCents,
		serviceChargeCents,
		discountCents,
		totalCents,
		issues,
	};
}
