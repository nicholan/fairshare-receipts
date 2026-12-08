import {
	tripAddMemberInputSchema,
	tripClaimModerationResponseSchema,
	tripClaimModerationUpdateInputSchema,
	tripCreateInputSchema,
	tripDetailSchema,
	tripGetInputSchema,
	tripJoinCodeResponseSchema,
	tripJoinInputSchema,
	tripJoinPreviewInputSchema,
	tripJoinPreviewResponseSchema,
	tripLinkMemberInputSchema,
	tripLinkMemberResponseSchema,
	tripListResponseSchema,
	tripMemberInviteCreateInputSchema,
	tripMemberInviteCreateResponseSchema,
	tripMemberLinkRequestResolveResponseSchema,
	tripMemberLinkRequestsResponseSchema,
	tripMemberRenameInputSchema,
	tripMemberRenameResponseSchema,
	tripMemberSummarySchema,
	tripRecoveryCandidatesInputSchema,
	tripRecoveryCandidatesResponseSchema,
	tripResolveMemberLinkRequestInputSchema,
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

	getJoinPreview: protectedProcedure
		.input(tripJoinPreviewInputSchema)
		.output(tripJoinPreviewResponseSchema)
		.query(async ({ ctx, input }) => {
			const result = await ctx.services.trips.getJoinPreview(input, ctx.caller);
			if (result.ok) {
				return result.preview;
			}
			if (result.reason === "rate_limited") {
				throw new TRPCError({
					code: "TOO_MANY_REQUESTS",
					message: "Too many join attempts; try again later",
					cause: { retryAfterSeconds: result.retryAfterSeconds },
				});
			}
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "That join code is not valid or has expired",
			});
		}),

	addMember: protectedProcedure
		.input(tripAddMemberInputSchema)
		.output(tripMemberSummarySchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.addMember(input, ctx.caller);
			if (result.ok) {
				return result.member;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can add members",
				});
			}
			if (result.reason === "limit_reached") {
				throw new TRPCError({
					code: "CONFLICT",
					message: "This trip has reached its member limit",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	createMemberInvite: protectedProcedure
		.input(tripMemberInviteCreateInputSchema)
		.output(tripMemberInviteCreateResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.createMemberInvite(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.invite;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can create member invites",
				});
			}
			if (result.reason === "invalid_member") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Only an unclaimed placeholder member can receive an invite",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	listMemberLinkRequests: protectedProcedure
		.input(tripGetInputSchema)
		.output(tripMemberLinkRequestsResponseSchema)
		.query(async ({ ctx, input }) => {
			const result = await ctx.services.trips.listMemberLinkRequests(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.list;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can view link requests",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	resolveMemberLinkRequest: protectedProcedure
		.input(tripResolveMemberLinkRequestInputSchema)
		.output(tripMemberLinkRequestResolveResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.resolveMemberLinkRequest(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.resolution;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can resolve link requests",
				});
			}
			if (result.reason === "conflict") {
				throw new TRPCError({
					code: "CONFLICT",
					message: "This link request is no longer pending",
				});
			}
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Link request not found",
			});
		}),

	listRecoveryCandidates: protectedProcedure
		.input(tripRecoveryCandidatesInputSchema)
		.output(tripRecoveryCandidatesResponseSchema)
		.query(async ({ ctx, input }) => {
			const result = await ctx.services.trips.listRecoveryCandidates(
				input,
				ctx.caller,
			);
			if (result.ok) {
				return result.candidates;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can view recovery candidates",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
		}),

	linkMember: protectedProcedure
		.input(tripLinkMemberInputSchema)
		.output(tripLinkMemberResponseSchema)
		.mutation(async ({ ctx, input }) => {
			const result = await ctx.services.trips.linkMember(input, ctx.caller);
			if (result.ok) {
				return result.link;
			}
			if (result.reason === "forbidden") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the trip host can link members",
				});
			}
			if (result.reason === "invalid_member") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Only an orphaned guest member can be linked to an active member",
				});
			}
			if (result.reason === "conflict") {
				throw new TRPCError({
					code: "CONFLICT",
					message: "The member is already linked",
				});
			}
			throw new TRPCError({ code: "NOT_FOUND", message: "Trip not found" });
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
