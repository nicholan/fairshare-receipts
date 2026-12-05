import { tripRouter } from "./routers/trips";
import { router } from "./trpc";

export const appRouter = router({
	trip: tripRouter,
});

export type AppRouter = typeof appRouter;
