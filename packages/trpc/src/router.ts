import { balanceRouter } from "./routers/balance";
import { claimRouter } from "./routers/claims";
import { quickSplitRouter } from "./routers/quick-split";
import { receiptRouter } from "./routers/receipts";
import { scanRouter } from "./routers/scans";
import { settlementRouter } from "./routers/settlements";
import { tripRouter } from "./routers/trips";
import { router } from "./trpc";

export const appRouter = router({
	trip: tripRouter,
	receipt: receiptRouter,
	claim: claimRouter,
	balance: balanceRouter,
	settlement: settlementRouter,
	quickSplit: quickSplitRouter,
	scan: scanRouter,
});

export type AppRouter = typeof appRouter;
