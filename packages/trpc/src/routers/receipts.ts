import {
	receiptPaymentSharesResponseSchema,
	receiptPaymentSharesSetInputSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

export const receiptRouter = router({
	setPaymentShares: protectedProcedure
		.input(receiptPaymentSharesSetInputSchema)
		.output(receiptPaymentSharesResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.receipts.setPaymentShares(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.paymentShares;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Receipt not found",
					});
				case "forbidden":
					throw new TRPCError({
						code: "FORBIDDEN",
						message:
							"Only the host or receipt creator can change payment shares",
					});
				case "receipt_confirmed":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Receipt is confirmed; payment shares cannot be changed",
					});
				case "settlements_exist":
					throw new TRPCError({
						code: "CONFLICT",
						message:
							"Claims and payment shares cannot change after a settlement is recorded",
					});
				case "invalid_member":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Payment share member is not an active trip member",
					});
				case "amount_mismatch":
					throw new TRPCError({
						code: "CONFLICT",
						message: "Payment shares must sum exactly to the receipt total",
					});
			}
		}),
});
