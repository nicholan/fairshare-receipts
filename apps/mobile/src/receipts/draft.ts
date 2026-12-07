import {
	type Cents,
	formatCents,
	parseAmountToCents,
	type ReceiptDetail,
	type ReceiptDraftInput,
	receiptDraftSchema,
	toCents,
	ZERO_CENTS,
} from "@fairshare/shared";
import * as v from "valibot";

/** One editable item row; amounts stay as text until submit. */
export interface ReceiptDraftItem {
	readonly key: string;
	readonly description: string;
	readonly quantity: string;
	readonly unitPrice: string;
	readonly total: string;
}

/** The full draft form state, including the amount fields as typed. */
export interface ReceiptDraft {
	readonly merchant: string;
	readonly purchasedAt: string;
	readonly items: readonly ReceiptDraftItem[];
	readonly tax: string;
	readonly tip: string;
	readonly serviceCharge: string;
	readonly discount: string;
	readonly total: string;
}

let nextDraftItemKey = 0;

/** A stable local key for React list rendering; never sent to the server. */
export function newDraftItem(
	overrides: Partial<Omit<ReceiptDraftItem, "key">> = {},
): ReceiptDraftItem {
	nextDraftItemKey += 1;
	return {
		key: `draft-item-${nextDraftItemKey}`,
		description: "",
		quantity: "1",
		unitPrice: "",
		total: "",
		...overrides,
	};
}

function todayIsoDate(): string {
	const now = new Date();
	const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
	return local.toISOString().slice(0, 10);
}

export function emptyReceiptDraft(): ReceiptDraft {
	return {
		merchant: "",
		purchasedAt: todayIsoDate(),
		items: [newDraftItem()],
		tax: "",
		tip: "",
		serviceCharge: "",
		discount: "",
		total: "",
	};
}

function displayCents(cents: Cents): string {
	return formatCents(cents, { showCurrency: false });
}

/** Prefills the editor from a server detail for the update flow. */
export function receiptDraftFromDetail(detail: ReceiptDetail): ReceiptDraft {
	return {
		merchant: detail.merchant ?? "",
		purchasedAt: detail.purchasedAt ?? "",
		items: detail.items.map((item) => ({
			key: item.id,
			description: item.description,
			quantity: String(item.quantity),
			unitPrice: displayCents(item.unitPriceCents),
			total: displayCents(item.totalCents),
		})),
		tax: displayCents(detail.taxCents),
		tip: displayCents(detail.tipCents),
		serviceCharge: displayCents(detail.serviceChargeCents),
		discount: displayCents(detail.discountCents),
		total: displayCents(detail.totalCents),
	};
}

function parseCentsField(value: string, label: string): Cents {
	if (value.trim().length === 0) {
		return ZERO_CENTS;
	}
	try {
		return parseAmountToCents(value);
	} catch {
		throw new Error(`${label} must be an amount like 12.50`);
	}
}

export type ParseReceiptDraftResult =
	| { readonly ok: true; readonly input: ReceiptDraftInput }
	| { readonly ok: false; readonly message: string };

/**
 * Converts the text form into the shared draft contract. Validation mirrors
 * the server so the user sees a field problem before a round trip; the server
 * remains authoritative.
 */
export function parseReceiptDraft(
	draft: ReceiptDraft,
): ParseReceiptDraftResult {
	try {
		const items = draft.items.map((item, index) => {
			const quantity = Number(item.quantity.replace(",", "."));
			if (!Number.isFinite(quantity)) {
				throw new Error(`Item ${index + 1} quantity must be a number`);
			}
			return {
				description: item.description,
				quantity,
				unitPriceCents: parseCentsField(
					item.unitPrice,
					`Item ${index + 1} unit price`,
				),
				totalCents: parseCentsField(item.total, `Item ${index + 1} total`),
			};
		});

		const candidate = {
			merchant: draft.merchant.trim().length === 0 ? null : draft.merchant,
			purchasedAt:
				draft.purchasedAt.trim().length === 0 ? null : draft.purchasedAt,
			items,
			taxCents: parseCentsField(draft.tax, "Tax"),
			tipCents: parseCentsField(draft.tip, "Tip"),
			serviceChargeCents: parseCentsField(
				draft.serviceCharge,
				"Service charge",
			),
			discountCents: parseCentsField(draft.discount, "Discount"),
			totalCents: parseCentsField(draft.total, "Total"),
		};

		const parsed = v.safeParse(receiptDraftSchema, candidate);
		if (!parsed.success) {
			return {
				ok: false,
				message: parsed.issues[0]?.message ?? "Check the receipt values.",
			};
		}
		return { ok: true, input: parsed.output };
	} catch (error) {
		return {
			ok: false,
			message:
				error instanceof Error ? error.message : "Check the receipt values.",
		};
	}
}

/** Live preview of items + extras; null while a field is unparseable. */
export function computedTotalCents(draft: ReceiptDraft): Cents | null {
	try {
		const itemsCents = draft.items.reduce(
			(total, item) => total + parseCentsField(item.total, "Item total"),
			0,
		);
		const extrasCents =
			parseCentsField(draft.tax, "Tax") +
			parseCentsField(draft.tip, "Tip") +
			parseCentsField(draft.serviceCharge, "Service charge") -
			parseCentsField(draft.discount, "Discount");
		return toCents(itemsCents + extrasCents);
	} catch {
		return null;
	}
}

/**
 * Computes a row total from quantity and unit price for the editor helper
 * button. Integer cents are rounded once, at the row level.
 */
export function lineTotalText(
	quantity: string,
	unitPrice: string,
): string | null {
	try {
		const parsedQuantity = Number(quantity.replace(",", "."));
		if (!Number.isFinite(parsedQuantity)) {
			return null;
		}
		const unitCents = parseAmountToCents(unitPrice);
		return displayCents(toCents(Math.round(unitCents * parsedQuantity)));
	} catch {
		return null;
	}
}
