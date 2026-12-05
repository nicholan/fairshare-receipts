import {
	receiptCreateInputSchema,
	receiptDetailSchema,
	receiptGetInputSchema,
	receiptPaymentSharesResponseSchema,
	receiptPaymentSharesSetInputSchema,
} from "@fairshare/shared";
import { TRPCError } from "@trpc/server";

import { protectedProcedure, router } from "../trpc";

const SETTLEMENT_FREEZE_MESSAGE =
	"Claims and payment shares cannot change after a settlement is recorded";
const PAYMENT_SHARES_MISMATCH_MESSAGE =
	"Payment shares must sum exactly to the receipt total";

export const receiptRouter = router({
	create: protectedProcedure
		.input(receiptCreateInputSchema)
		.output(receiptDetailSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.receipts.create(input, ctx.caller);
			if (result.ok) {
				return result.receipt;
			}

			switch (result.reason) {
				case "not_found":
					throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
				case "invalid_amounts":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Receipt amounts are invalid",
					});
			}
		}),

	get: protectedProcedure
		.input(receiptGetInputSchema)
		.output(receiptDetailSchema)
		.query(async ({ ctx, input }) => {
			const receipt = await ctx.services.receipts.get(input, ctx.caller);
			if (receipt === null) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Receipt not found",
				});
			}
			return receipt;
		}),

	confirm: protectedProcedure
		.input(receiptGetInputSchema)
		.output(receiptDetailSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.receipts.confirm(input, ctx.caller);
			if (result.ok) {
				return result.receipt;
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
							"Only the host or receipt creator can confirm this receipt",
					});
				case "settlements_exist":
					throw new TRPCError({
						code: "CONFLICT",
						message: SETTLEMENT_FREEZE_MESSAGE,
					});
				case "amount_mismatch":
					throw new TRPCError({
						code: "CONFLICT",
						message: PAYMENT_SHARES_MISMATCH_MESSAGE,
					});
				case "reconciliation_mismatch":
					throw new TRPCError({
						code: "CONFLICT",
						message:
							"Receipt items and extras must add up to the total before confirmation",
					});
			}
		}),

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
						message: SETTLEMENT_FREEZE_MESSAGE,
					});
				case "invalid_member":
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Payment share member is not an active trip member",
					});
				case "amount_mismatch":
					throw new TRPCError({
						code: "CONFLICT",
						message: PAYMENT_SHARES_MISMATCH_MESSAGE,
					});
			}
		}),
});
