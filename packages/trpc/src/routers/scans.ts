import {
	receiptScanProcessInputSchema,
	receiptScanProcessResultSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const scanRouter = router({
	process: protectedProcedure
		.input(receiptScanProcessInputSchema)
		.output(receiptScanProcessResultSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.extraction.process(input, ctx.caller);
			if (result.ok) {
				return result.result;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Scan not found",
					});
				case "conflict":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Scan is already being processed",
					});
				case "rate_limited":
					throw new TRPCError({
						code: "TOO_MANY_REQUESTS",
						message: "Too many OCR requests; try again later",
						cause: { retryAfterSeconds: result.retryAfterSeconds },
					});
			}
		}),
});
