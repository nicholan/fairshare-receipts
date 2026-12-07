import { type Cents, type SplitResult, splitReceipt } from "@fairshare/shared";

export interface QuickSplitMember {
	readonly id: string;
	readonly name: string;
}

export interface QuickSplitItem {
	readonly id: string;
	readonly description: string;
	readonly totalCents: Cents;
	readonly claimantIds: readonly string[];
}

export interface QuickSplitInput {
	readonly members: readonly QuickSplitMember[];
	readonly items: readonly QuickSplitItem[];
	readonly taxCents?: Cents;
	readonly tipCents?: Cents;
}

/**
 * Local-only single-receipt calculation. It reuses the same even item split and
 * proportional extras allocation as a real trip receipt, but persists nothing.
 */
export function computeQuickSplit(input: QuickSplitInput): SplitResult {
	if (input.members.length === 0) {
		throw new RangeError("Add at least one person");
	}

	const claims: Record<string, readonly string[]> = {};
	for (const item of input.items) {
		claims[item.id] = item.claimantIds;
	}

	return splitReceipt({
		participants: input.members.map((member) => member.id),
		items: input.items.map((item) => ({
			id: item.id,
			totalCents: item.totalCents,
		})),
		claims,
		taxCents: input.taxCents,
		tipCents: input.tipCents,
	});
}
