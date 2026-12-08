import {
	itemClaimAssignInputSchema,
	itemClaimModerateInputSchema,
	itemClaimModerateResponseSchema,
	itemClaimSetInputSchema,
	itemClaimSetResponseSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const claimRouter = router({
	assign: protectedProcedure
		.input(itemClaimAssignInputSchema)
		.output(itemClaimSetResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.claims.assign(input, ctx.caller);
			if (result.ok) {
				return result.claim;
			}
			switch (result.reason) {
				case "not_found":
					throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
				case "forbidden":
					throw new TRPCError({
						code: "FORBIDDEN",
						message:
							"Only the host or an enabled receipt creator can assign claims",
					});
				case "invalid_member":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Claim member does not belong to this trip",
					});
				case "receipt_not_confirmed":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Receipt must be confirmed before claims can change",
					});
			}
		}),

	setOwn: protectedProcedure
		.input(itemClaimSetInputSchema)
		.output(itemClaimSetResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.claims.setOwn(input, ctx.caller);
			if (result.ok) {
				return result.claim;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
				case "receipt_not_confirmed":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Receipt must be confirmed before claims can change",
					});
			}
		}),

	moderate: protectedProcedure
		.input(itemClaimModerateInputSchema)
		.output(itemClaimModerateResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.claims.moderate(input, ctx.caller);
			if (result.ok) {
				return result.moderation;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
				case "forbidden":
					throw new TRPCError({
						code: "FORBIDDEN",
						message:
							"Only the host or an enabled receipt creator can moderate claims",
					});
				case "invalid_member":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Claim member does not belong to this trip",
					});
				case "receipt_not_confirmed":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Receipt must be confirmed before claims can change",
					});
			}
		}),
});
