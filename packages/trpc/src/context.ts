import type {
	AuthPrincipal,
	TripCreateInput,
	TripDetail,
	TripGetInput,
	TripListResponse,
} from "@fairshare/shared";

/** The authenticated caller, reduced to the shared principal shape. */
export type Caller = AuthPrincipal;

/**
 * Port implemented by `apps/api`. Procedures never see D1, Hono, `Date`
 * objects, or database rows; the implementation maps persisted rows to the
 * shared JSON DTOs.
 */
export interface TripService {
	create(input: TripCreateInput, caller: Caller): Promise<TripDetail>;
	list(caller: Caller): Promise<TripListResponse>;
	/** Returns null when the trip is missing or the caller may not access it. */
	get(input: TripGetInput, caller: Caller): Promise<TripDetail | null>;
}

export interface AppServices {
	readonly trips: TripService;
}

export interface Context {
	readonly caller: Caller | null;
	readonly services: AppServices;
}
