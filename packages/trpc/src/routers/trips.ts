import {
	tripCreateInputSchema,
	tripDetailSchema,
	tripGetInputSchema,
	tripListResponseSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const tripRouter = router({
	create: protectedProcedure
		.input(tripCreateInputSchema)
		.output(tripDetailSchema)
		.mutation(({ ctx, input }) => ctx.services.trips.create(input, ctx.caller)),

	list: protectedProcedure
		.output(tripListResponseSchema)
		.query(({ ctx }) => ctx.services.trips.list(ctx.caller)),

	get: protectedProcedure
		.input(tripGetInputSchema)
		.output(tripDetailSchema)
		.query(async ({ ctx, input }) => {
			const trip = await ctx.services.trips.get(input, ctx.caller);
			if (trip === null) {
				// A missing trip and an inaccessible trip are intentionally
				// indistinguishable (ADR-0007).
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Trip not found",
				});
			}
			return trip;
		}),
});
