/**
 * Type-only client entry point. Mobile imports `AppRouter` from here; the
 * runtime router lives at `@fairshare/trpc/router` and is for `apps/api` only.
 * Keeping this file free of runtime exports prevents Metro from pulling server
 * code into the app (ADR-0009).
 */

export type {
	AppServices,
	BalanceService,
	Caller,
	ClaimService,
	Context,
	ExtractionService,
	QuickSplitService,
	ReceiptScanParseOutcome,
	ReceiptScanProcessOutcome,
	ReceiptService,
	SettlementService,
	TripJoinResult,
	TripService,
} from "./context";
export type { AppRouter } from "./router";
