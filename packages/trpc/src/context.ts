import type {
	AuthPrincipal,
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
}

export interface AppServices {
	readonly trips: TripService;
}

export interface Context {
	readonly caller: Caller | null;
	readonly services: AppServices;
}
