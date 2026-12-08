import { formatCents, parseAmountToCents, toCents } from "@fairshare/shared";

/**
 * Form helpers for recording a settlement on the Balances screen (ADR-0016).
 *
 * The server remains authoritative for the outstanding-balance cap; these
 * helpers provide immediate feedback and avoid submitting an obviously invalid
 * amount.
 */

/** Locale-independent prefill that `parseAmountToCents` can read back. */
export function settlementAmountInput(amountCents: number): string {
	return (amountCents / 100).toFixed(2);
}

export type SettledAmountResult =
	| { readonly ok: true; readonly amountCents: number }
	| { readonly ok: false; readonly message: string };

export function parseSettlementAmount(input: {
	readonly text: string;
	readonly maxCents: number;
}): SettledAmountResult {
	let amountCents: number;
	try {
		amountCents = parseAmountToCents(input.text);
	} catch {
		return { ok: false, message: "Enter a valid amount, for example 12.50." };
	}
	if (amountCents <= 0) {
		return { ok: false, message: "The amount must be positive." };
	}
	if (amountCents > input.maxCents) {
		return {
			ok: false,
			message: `The most outstanding here is ${formatCents(toCents(input.maxCents))}.`,
		};
	}
	return { ok: true, amountCents };
}

/**
 * The host may record any pair; another member may record only a payment from
 * their own membership. The server re-checks this, so this is a display gate.
 */
export function canRecordSettlement(input: {
	readonly viewerMemberId: string | null;
	readonly isHost: boolean;
	readonly fromMemberId: string;
}): boolean {
	return (
		input.isHost ||
		(input.viewerMemberId !== null &&
			input.fromMemberId === input.viewerMemberId)
	);
}
