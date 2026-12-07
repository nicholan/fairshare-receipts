import {
	tripBalanceGetInputSchema,
	tripBalanceSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const balanceRouter = router({
	getTrip: protectedProcedure
		.input(tripBalanceGetInputSchema)
		.output(tripBalanceSchema)
		.query(async ({ ctx, input }) => {
			const balance = await ctx.services.balance.getTrip(input, ctx.caller);
			if (balance === null) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
			}
			return balance;
		}),
});
