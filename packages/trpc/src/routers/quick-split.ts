import {
	quickSplitDetailSchema,
	quickSplitGetInputSchema,
	quickSplitListResponseSchema,
	quickSplitSaveInputSchema,
	quickSplitSummarySchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const quickSplitRouter = router({
	save: protectedProcedure
		.input(quickSplitSaveInputSchema)
		.output(quickSplitSummarySchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.quickSplits.save(input, ctx.caller);
			if (result.ok) {
				return result.split;
			}
			throw new TRPCError({
				code: "BAD_REQUEST",
				message:
					result.reason === "empty"
						? "A quick split needs a non-zero total"
						: "Quick split amounts are invalid",
			});
		}),

	list: protectedProcedure
		.output(quickSplitListResponseSchema)
		.query(async ({ ctx }) => {
			return ctx.services.quickSplits.list(ctx.caller);
		}),

	get: protectedProcedure
		.input(quickSplitGetInputSchema)
		.output(quickSplitDetailSchema)
		.query(async ({ ctx, input }) => {
			const result = await ctx.services.quickSplits.get(input, ctx.caller);
			if (result.ok) {
				return result.split;
			}
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Saved quick split not found",
			});
		}),
});
