import { initTRPC, TRPCError } from "@trpc/server";

import type { Context } from "./context";
import { toApiErrorCode, toPublicMessage } from "./errors";

/**
 * The transport contract for domain procedures. The router is mounted in
 * `apps/api`; it never imports Hono, D1, or Cloudflare bindings (ADR-0009).
 */
const t = initTRPC.context<Context>().create({
	errorFormatter({ shape, error }) {
		const apiCode = toApiErrorCode(error.code);
		const message = toPublicMessage(apiCode, error.message);
		// tRPC's default shape can include a stack for internal failures. Never
		// put it on the wire; the server logs details instead.
		const { stack: _stack, ...data } = shape.data;
		return {
			...shape,
			message,
			data: {
				...data,
				apiError: { code: apiCode, message },
			},
		};
	},
});

export const router = t.router;

export const publicProcedure = t.procedure;

/**
 * Every domain procedure requires a resolved local session. The context
 * carries a minimal principal; session resolution stays in `apps/api`.
 */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
	if (ctx.caller === null) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "Authentication required",
		});
	}
	return next({ ctx: { caller: ctx.caller } });
});
