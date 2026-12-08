import { and, desc, eq } from "drizzle-orm";

import type { QuickSplit } from "../schema";
import { quickSplits } from "../schema";
import type { Database } from "./identity";

export async function insertQuickSplit(
	db: Database,
	input: {
		readonly id: string;
		readonly ownerPrincipalId: string;
		readonly title: string;
		readonly currency: string;
		readonly totalCents: number;
		readonly participantCount: number;
		readonly itemCount: number;
		readonly payload: string;
		readonly now: Date;
	},
): Promise<QuickSplit> {
	const [row] = await db
		.insert(quickSplits)
		.values({
			id: input.id,
			ownerPrincipalId: input.ownerPrincipalId,
			title: input.title,
			currency: input.currency,
			totalCents: input.totalCents,
			participantCount: input.participantCount,
			itemCount: input.itemCount,
			payload: input.payload,
			createdAt: input.now,
		})
		.returning();
	if (row === undefined) {
		throw new Error("Failed to save quick split");
	}
	return row;
}

export async function getQuickSplitForPrincipal(
	db: Database,
	input: { readonly id: string; readonly ownerPrincipalId: string },
): Promise<QuickSplit | null> {
	const [row] = await db
		.select()
		.from(quickSplits)
		.where(
			and(
				eq(quickSplits.id, input.id),
				eq(quickSplits.ownerPrincipalId, input.ownerPrincipalId),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function listQuickSplitsForPrincipal(
	db: Database,
	principalId: string,
	limit = 50,
): Promise<QuickSplit[]> {
	return db
		.select()
		.from(quickSplits)
		.where(eq(quickSplits.ownerPrincipalId, principalId))
		.orderBy(desc(quickSplits.createdAt), desc(quickSplits.id))
		.limit(limit);
}
