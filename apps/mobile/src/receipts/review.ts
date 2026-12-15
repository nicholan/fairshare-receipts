import {
	type Cents,
	formatCents,
	type ReceiptReviewDraft,
	type ReceiptReviewIssue,
	type ReceiptReviewIssueCode,
} from "@fairshare/shared";

import { newDraftItem, type ReceiptDraft } from "./draft";

const REVIEW_ISSUE_MESSAGES: Record<ReceiptReviewIssueCode, string> = {
	missing_geometry:
		"Some text positions were unclear; check the parsed lines carefully.",
	currency_not_found:
		"No EUR marker was found. FairShare only supports EUR receipts.",
	unsupported_currency:
		"This receipt appears to use another currency. FairShare only supports EUR.",
	ambiguous_date: "The receipt date was ambiguous; enter it manually.",
	missing_items:
		"No line items were recognized; add them manually or use another photo.",
	ambiguous_item:
		"One or more item lines were not clear enough to parse exactly.",
	item_unit_price_missing:
		"The unit price could not be derived exactly; check this item.",
	missing_total:
		"No total was recognized; enter it manually or use another photo.",
	ambiguous_total: "Multiple totals were found; choose the correct total.",
	ambiguous_amount:
		"An extra or discount amount was ambiguous; check those fields.",
	reconciliation_mismatch:
		"Items and extras do not add up to the printed total.",
};

function displayCents(cents: Cents | null): string {
	return cents === null ? "" : formatCents(cents, { showCurrency: false });
}

function quantityText(quantity: number | null): string {
	return quantity === null ? "" : String(quantity);
}

/**
 * Turns the parser's non-authoritative review draft into the existing editor
 * state. Missing values stay blank; the user must review and validate through
 * the normal receipt draft contract before creation.
 */
export function receiptDraftFromReviewDraft(
	draft: ReceiptReviewDraft,
): ReceiptDraft {
	const items =
		draft.items.length === 0
			? [newDraftItem()]
			: draft.items.map((item) =>
					newDraftItem({
						description: item.description,
						quantity: quantityText(item.quantity),
						unitPrice: displayCents(item.unitPriceCents),
						total: displayCents(item.totalCents),
					}),
				);

	return {
		merchant: draft.merchant ?? "",
		purchasedAt: draft.purchasedAt ?? "",
		items,
		tax: displayCents(draft.taxCents),
		tip: displayCents(draft.tipCents),
		serviceCharge: displayCents(draft.serviceChargeCents),
		discount: displayCents(draft.discountCents),
		total: displayCents(draft.totalCents),
	};
}

function issueLabel(issue: ReceiptReviewIssue): string {
	const message = REVIEW_ISSUE_MESSAGES[issue.code];
	return issue.itemIndex === undefined
		? message
		: `Item ${issue.itemIndex + 1}: ${message}`;
}

/** Stable, deduplicated review copy for the scan prefill screen. */
export function describeReviewIssues(
	issues: readonly ReceiptReviewIssue[],
): string[] {
	const messages = new Set<string>();
	for (const issue of issues) {
		messages.add(issueLabel(issue));
	}
	return [...messages];
}
