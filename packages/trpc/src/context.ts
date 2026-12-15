import type {
	AuthPrincipal,
	ItemClaimAssignInput,
	ItemClaimModerateInput,
	ItemClaimModerateResponse,
	ItemClaimSetInput,
	ItemClaimSetResponse,
	QuickSplitDetail,
	QuickSplitGetInput,
	QuickSplitListResponse,
	QuickSplitSaveInput,
	QuickSplitSummary,
	ReceiptCreateInput,
	ReceiptDetail,
	ReceiptGetInput,
	ReceiptListInput,
	ReceiptListResponse,
	ReceiptPaymentSharesResponse,
	ReceiptPaymentSharesSetInput,
	ReceiptScanParseInput,
	ReceiptScanParseResult,
	ReceiptScanProcessInput,
	ReceiptScanProcessResult,
	ReceiptUpdateInput,
	SettlementRecordInput,
	SettlementSummary,
	SettlementVoidInput,
	TripAddMemberInput,
	TripBalance,
	TripBalanceGetInput,
	TripClaimModerationResponse,
	TripClaimModerationUpdateInput,
	TripCreateInput,
	TripDetail,
	TripGetInput,
	TripJoinCodeResponse,
	TripJoinInput,
	TripJoinPreviewInput,
	TripJoinPreviewResponse,
	TripLinkMemberInput,
	TripLinkMemberResponse,
	TripListResponse,
	TripMemberInviteCreateInput,
	TripMemberInviteCreateResponse,
	TripMemberLinkRequestResolveResponse,
	TripMemberLinkRequestsResponse,
	TripMemberRenameInput,
	TripMemberRenameResponse,
	TripMemberSummary,
	TripRecoveryCandidatesInput,
	TripRecoveryCandidatesResponse,
	TripResolveMemberLinkRequestInput,
} from "@fairshare/shared";

/** The authenticated caller, reduced to the shared principal shape. */
export type Caller = AuthPrincipal;

/**
 * Port implemented by `apps/api`. Procedures never see D1, Hono, `Date`
 * objects, or database rows; the implementation maps persisted rows to the
 * shared JSON DTOs.
 */
export type TripJoinResult =
	| { readonly ok: true; readonly trip: TripDetail }
	| { readonly ok: false; readonly reason: "invalid_code" }
	| {
			readonly ok: false;
			readonly reason: "rate_limited";
			readonly retryAfterSeconds: number;
	  };

export type TripJoinPreviewResult =
	| { readonly ok: true; readonly preview: TripJoinPreviewResponse }
	| { readonly ok: false; readonly reason: "invalid_code" }
	| {
			readonly ok: false;
			readonly reason: "rate_limited";
			readonly retryAfterSeconds: number;
	  };

export type TripRecoveryCandidatesResult =
	| { readonly ok: true; readonly candidates: TripRecoveryCandidatesResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type TripJoinCodeResult =
	| { readonly ok: true; readonly joinCode: TripJoinCodeResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type TripMemberRenameResult =
	| { readonly ok: true; readonly member: TripMemberRenameResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type TripAddMemberResult =
	| { readonly ok: true; readonly member: TripMemberSummary }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "forbidden" | "limit_reached";
	  };

export type TripMemberInviteResult =
	| { readonly ok: true; readonly invite: TripMemberInviteCreateResponse }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "forbidden" | "invalid_member";
	  };

export type TripLinkMemberResult =
	| { readonly ok: true; readonly link: TripLinkMemberResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_member"
				| "conflict";
	  };

export type TripMemberLinkRequestsResult =
	| { readonly ok: true; readonly list: TripMemberLinkRequestsResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type TripResolveMemberLinkRequestResult =
	| {
			readonly ok: true;
			readonly resolution: TripMemberLinkRequestResolveResponse;
	  }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "forbidden" | "conflict";
	  };

export type TripClaimModerationResult =
	| { readonly ok: true; readonly setting: TripClaimModerationResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type QuickSplitSaveResult =
	| { readonly ok: true; readonly split: QuickSplitSummary }
	| { readonly ok: false; readonly reason: "invalid" | "empty" };

export type QuickSplitGetResult =
	| { readonly ok: true; readonly split: QuickSplitDetail }
	| { readonly ok: false; readonly reason: "not_found" };

export type ReceiptPaymentSharesResult =
	| { readonly ok: true; readonly paymentShares: ReceiptPaymentSharesResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "receipt_confirmed"
				| "invalid_member"
				| "amount_mismatch";
	  };

export type ReceiptCreateResult =
	| { readonly ok: true; readonly receipt: ReceiptDetail }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "invalid_amounts" | "conflict";
	  };

export type ReceiptScanParseOutcome =
	| { readonly ok: true; readonly result: ReceiptScanParseResult }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "conflict";
	  };

export type ReceiptScanProcessOutcome =
	| { readonly ok: true; readonly result: ReceiptScanProcessResult }
	| { readonly ok: false; readonly reason: "not_found" | "conflict" }
	| {
			readonly ok: false;
			readonly reason: "rate_limited";
			readonly retryAfterSeconds: number;
	  };

export type ReceiptUpdateResult =
	| { readonly ok: true; readonly receipt: ReceiptDetail }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_amounts"
				| "receipt_confirmed"
				| "conflict";
	  };

export type ReceiptConfirmResult =
	| { readonly ok: true; readonly receipt: ReceiptDetail }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "amount_mismatch"
				| "reconciliation_mismatch";
	  };

export type ItemClaimAssignResult =
	| { readonly ok: true; readonly claim: ItemClaimSetResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_member"
				| "receipt_not_confirmed";
	  };

export type ItemClaimSetResult =
	| { readonly ok: true; readonly claim: ItemClaimSetResponse }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "receipt_not_confirmed";
	  };

export type ItemClaimModerateResult =
	| { readonly ok: true; readonly moderation: ItemClaimModerateResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_member"
				| "receipt_not_confirmed";
	  };

export type SettlementRecordResult =
	| { readonly ok: true; readonly settlement: SettlementSummary }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_member"
				| "same_principal"
				| "amount_exceeds_balance";
	  };

export type SettlementVoidResult =
	| { readonly ok: true; readonly settlement: SettlementSummary }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export interface TripService {
	create(input: TripCreateInput, caller: Caller): Promise<TripDetail>;
	list(caller: Caller): Promise<TripListResponse>;
	/** Returns null when the trip is missing or the caller may not access it. */
	get(input: TripGetInput, caller: Caller): Promise<TripDetail | null>;
	join(input: TripJoinInput, caller: Caller): Promise<TripJoinResult>;
	/** Pre-join lookup of unclaimed placeholders for a valid join code. */
	getJoinPreview(
		input: TripJoinPreviewInput,
		caller: Caller,
	): Promise<TripJoinPreviewResult>;
	/** Host-only placeholder creation (ADR-0013). */
	addMember(
		input: TripAddMemberInput,
		caller: Caller,
	): Promise<TripAddMemberResult>;
	/** Host-only single-use token for one placeholder member. */
	createMemberInvite(
		input: TripMemberInviteCreateInput,
		caller: Caller,
	): Promise<TripMemberInviteResult>;
	/** Host-only list of pending placeholder-link requests. */
	listMemberLinkRequests(
		input: TripGetInput,
		caller: Caller,
	): Promise<TripMemberLinkRequestsResult>;
	/** Host-only candidates for the recovery-link UI. */
	listRecoveryCandidates(
		input: TripRecoveryCandidatesInput,
		caller: Caller,
	): Promise<TripRecoveryCandidatesResult>;
	/** Host-only recovery: merge an orphaned guest member into a new member. */
	linkMember(
		input: TripLinkMemberInput,
		caller: Caller,
	): Promise<TripLinkMemberResult>;
	/** Host-only approval/denial of a pending placeholder-link request. */
	resolveMemberLinkRequest(
		input: TripResolveMemberLinkRequestInput,
		caller: Caller,
	): Promise<TripResolveMemberLinkRequestResult>;
	/** Host-only; returns not_found/forbidden rather than leaking the code. */
	getJoinCode(input: TripGetInput, caller: Caller): Promise<TripJoinCodeResult>;
	rotateJoinCode(
		input: TripGetInput,
		caller: Caller,
	): Promise<TripJoinCodeResult>;
	/** Host can rename any active member; a member can rename themself. */
	renameMember(
		input: TripMemberRenameInput,
		caller: Caller,
	): Promise<TripMemberRenameResult>;
	/** Host-only; changes the claim moderation policy for future actions. */
	updateClaimModeration(
		input: TripClaimModerationUpdateInput,
		caller: Caller,
	): Promise<TripClaimModerationResult>;
}

export interface ReceiptService {
	/** Any active trip member may create a draft receipt. */
	create(
		input: ReceiptCreateInput,
		caller: Caller,
	): Promise<ReceiptCreateResult>;
	/** Any active trip member may read a receipt on their trip. */
	get(input: ReceiptGetInput, caller: Caller): Promise<ReceiptDetail | null>;
	/** Any active trip member may list a trip's receipt summaries. */
	list(
		input: ReceiptListInput,
		caller: Caller,
	): Promise<ReceiptListResponse | null>;
	/** Host or receipt creator; full draft replacement while unconfirmed. */
	update(
		input: ReceiptUpdateInput,
		caller: Caller,
	): Promise<ReceiptUpdateResult>;
	/** Host or receipt creator; requires reconciled items and exact shares. */
	confirm(
		input: ReceiptGetInput,
		caller: Caller,
	): Promise<ReceiptConfirmResult>;
	/** Host or receipt creator; replaces the full set while unconfirmed. */
	setPaymentShares(
		input: ReceiptPaymentSharesSetInput,
		caller: Caller,
	): Promise<ReceiptPaymentSharesResult>;
}

export interface ExtractionService {
	/** Process one owned, uploaded scan through the configured OCR provider. */
	process(
		input: ReceiptScanProcessInput,
		caller: Caller,
	): Promise<ReceiptScanProcessOutcome>;
	/** Deterministically parse stored OCR observations into a review draft. */
	parse(
		input: ReceiptScanParseInput,
		caller: Caller,
	): Promise<ReceiptScanParseOutcome>;
}

export interface BalanceService {
	/** Any active trip member may read balances with applied settlements. */
	getTrip(
		input: TripBalanceGetInput,
		caller: Caller,
	): Promise<TripBalance | null>;
}

export interface SettlementService {
	/** Host or payer records one payment between active trip members. */
	record(
		input: SettlementRecordInput,
		caller: Caller,
	): Promise<SettlementRecordResult>;
	/** Host-only soft void; the row and its history are retained. */
	void(
		input: SettlementVoidInput,
		caller: Caller,
	): Promise<SettlementVoidResult>;
}

export interface ClaimService {
	/** Self-service toggle for the caller's own active membership. */
	setOwn(input: ItemClaimSetInput, caller: Caller): Promise<ItemClaimSetResult>;
	/** Host/enabled creator adds or removes a claim for another member. */
	assign(
		input: ItemClaimAssignInput,
		caller: Caller,
	): Promise<ItemClaimAssignResult>;
	/** Host, or an enabled receipt creator, removes one member's claim. */
	moderate(
		input: ItemClaimModerateInput,
		caller: Caller,
	): Promise<ItemClaimModerateResult>;
}

export interface QuickSplitService {
	/** Persist a server-recomputed snapshot for the caller's account history. */
	save(
		input: QuickSplitSaveInput,
		caller: Caller,
	): Promise<QuickSplitSaveResult>;
	/** Newest-first saved splits owned by the caller's principal. */
	list(caller: Caller): Promise<QuickSplitListResponse>;
	/** Full saved snapshot, including items and claimant ids. */
	get(input: QuickSplitGetInput, caller: Caller): Promise<QuickSplitGetResult>;
}

export interface AppServices {
	readonly quickSplits: QuickSplitService;
	readonly trips: TripService;
	readonly receipts: ReceiptService;
	readonly extraction: ExtractionService;
	readonly claims: ClaimService;
	readonly balance: BalanceService;
	readonly settlement: SettlementService;
}

export interface Context {
	readonly caller: Caller | null;
	readonly services: AppServices;
}
