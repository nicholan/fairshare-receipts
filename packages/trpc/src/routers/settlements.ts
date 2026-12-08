import {
	settlementRecordInputSchema,
	settlementSummarySchema,
	settlementVoidInputSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const settlementRouter = router({
	record: protectedProcedure
		.input(settlementRecordInputSchema)
		.output(settlementSummarySchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.settlement.record(input, ctx.caller);
			if (result.ok) {
				return result.settlement;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
				case "forbidden":
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Only the trip host or the payer can record this payment",
					});
				case "invalid_member":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Both members must be active on this trip",
					});
				case "same_principal":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "A settlement needs two different people",
					});
				case "amount_exceeds_balance":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "That amount is more than the outstanding balance",
					});
			}
		}),

	void: protectedProcedure
		.input(settlementVoidInputSchema)
		.output(settlementSummarySchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.settlement.void(input, ctx.caller);
			if (result.ok) {
				return result.settlement;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Settlement not found",
					});
				case "forbidden":
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Only the trip host can void a settlement",
					});
			}
		}),
});
