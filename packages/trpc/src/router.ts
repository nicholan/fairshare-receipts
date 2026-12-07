import { balanceRouter } from "./routers/balance";
import { claimRouter } from "./routers/claims";
import { quickSplitRouter } from "./routers/quick-split";
import { receiptRouter } from "./routers/receipts";
import { tripRouter } from "./routers/trips";
import { router } from "./trpc";

export const appRouter = router({
	trip: tripRouter,
	receipt: receiptRouter,
	claim: claimRouter,
	balance: balanceRouter,
	quickSplit: quickSplitRouter,
});

export type AppRouter = typeof appRouter;
