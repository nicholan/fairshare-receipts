import {
	tripClaimModerationResponseSchema,
	tripClaimModerationUpdateInputSchema,
	tripCreateInputSchema,
	tripDetailSchema,
	tripGetInputSchema,
	tripJoinCodeResponseSchema,
	tripJoinInputSchema,
	tripListResponseSchema,
	tripMemberRenameInputSchema,
	tripMemberRenameResponseSchema,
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

	join: protectedProcedure
		.input(tripJoinInputSchema)
		.output(tripDetailSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.join(input, ctx.caller);
			if (result.ok) {
				return result.trip;
			}
			if (result.reason === "rate_limited") {
				throw new TRPCError({
					code: "TOO_MANY_REQUESTS",
					message: "Too many join attempts; try again later",
					cause: { retryAfterSeconds: result.retryAfterSeconds },
				});
			}
			// Nonexistent, expired, locked, and per-code-limited attempts are
			// deliberately indistinguishable.
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "That join code is not valid or has expired",
			});
		}),

	getJoinCode: protectedProcedure
		.input(tripGetInputSchema)
		.output(tripJoinCodeResponseSchema)
		.query(async ({ ctx, input }) => {
			const result = await ctx.services.trips.getJoinCode(input, ctx.caller);
			if (result.ok) {
				return result.joinCode;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can view the join code",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	rotateJoinCode: protectedProcedure
		.input(tripGetInputSchema)
		.output(tripJoinCodeResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.rotateJoinCode(input, ctx.caller);
			if (result.ok) {
				return result.joinCode;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can rotate the join code",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	renameMember: protectedProcedure
		.input(tripMemberRenameInputSchema)
		.output(tripMemberRenameResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.renameMember(input, ctx.caller);
			if (result.ok) {
				return result.member;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the host or the member can rename this member",
				});
			}
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Trip member not found",
			});
		}),

	updateClaimModeration: protectedProcedure
		.input(tripClaimModerationUpdateInputSchema)
		.output(tripClaimModerationResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.updateClaimModeration(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.setting;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can change claim moderation",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),
});
