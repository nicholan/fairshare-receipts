import type {
	AuthPrincipal,
	ItemClaimModerateInput,
	ItemClaimModerateResponse,
	ItemClaimSetInput,
	ItemClaimSetResponse,
	ReceiptPaymentSharesResponse,
	ReceiptPaymentSharesSetInput,
	TripClaimModerationResponse,
	TripClaimModerationUpdateInput,
	TripCreateInput,
	TripDetail,
	TripGetInput,
	TripJoinCodeResponse,
	TripJoinInput,
	TripListResponse,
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

export type TripJoinCodeResult =
	| { readonly ok: true; readonly joinCode: TripJoinCodeResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type TripClaimModerationResult =
	| { readonly ok: true; readonly setting: TripClaimModerationResponse }
	| { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type ReceiptPaymentSharesResult =
	| { readonly ok: true; readonly paymentShares: ReceiptPaymentSharesResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "receipt_confirmed"
				| "settlements_exist"
				| "invalid_member"
				| "amount_mismatch";
	  };

export type ItemClaimSetResult =
	| { readonly ok: true; readonly claim: ItemClaimSetResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "receipt_not_confirmed"
				| "settlements_exist";
	  };

export type ItemClaimModerateResult =
	| { readonly ok: true; readonly moderation: ItemClaimModerateResponse }
	| {
			readonly ok: false;
			readonly reason:
				| "not_found"
				| "forbidden"
				| "invalid_member"
				| "receipt_not_confirmed"
				| "settlements_exist";
	  };

export interface TripService {
	create(input: TripCreateInput, caller: Caller): Promise<TripDetail>;
	list(caller: Caller): Promise<TripListResponse>;
	/** Returns null when the trip is missing or the caller may not access it. */
	get(input: TripGetInput, caller: Caller): Promise<TripDetail | null>;
	join(input: TripJoinInput, caller: Caller): Promise<TripJoinResult>;
	/** Host-only; returns not_found/forbidden rather than leaking the code. */
	getJoinCode(input: TripGetInput, caller: Caller): Promise<TripJoinCodeResult>;
	rotateJoinCode(
		input: TripGetInput,
		caller: Caller,
	): Promise<TripJoinCodeResult>;
	/** Host-only; changes the claim moderation policy for future actions. */
	updateClaimModeration(
		input: TripClaimModerationUpdateInput,
		caller: Caller,
	): Promise<TripClaimModerationResult>;
}

export interface ReceiptService {
	/** Host or receipt creator; replaces the full set while unconfirmed. */
	setPaymentShares(
		input: ReceiptPaymentSharesSetInput,
		caller: Caller,
	): Promise<ReceiptPaymentSharesResult>;
}

export interface ClaimService {
	/** Self-service toggle for the caller's own active membership. */
	setOwn(input: ItemClaimSetInput, caller: Caller): Promise<ItemClaimSetResult>;
	/** Host, or an enabled receipt creator, removes one member's claim. */
	moderate(
		input: ItemClaimModerateInput,
		caller: Caller,
	): Promise<ItemClaimModerateResult>;
}

export interface AppServices {
	readonly trips: TripService;
	readonly receipts: ReceiptService;
	readonly claims: ClaimService;
}

export interface Context {
	readonly caller: Caller | null;
	readonly services: AppServices;
}
