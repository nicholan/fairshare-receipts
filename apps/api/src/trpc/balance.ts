import {
	type Database,
	listConfirmedReceiptsForTrip,
	listReceiptItemClaims,
	listReceiptItems,
	listReceiptPaymentShares,
	listTripMemberPrincipals,
	listTripMembers,
	listTripSettlements,
	type Settlement,
	type Trip,
	type TripMember,
	type TripMemberPrincipal,
} from "@fairshare/db";
import {
	applySettlements,
	buildBalances,
	type Cents,
	type ParticipantBalance,
	type ParticipantSettlement,
	type SettlementSummary,
	simplifyDebts,
	splitReceipt,
	sumCents,
	type TripBalance,
	type TripBalanceMember,
	type TripBalanceTransfer,
	toCents,
	toPrincipalContributions,
	ZERO_CENTS,
} from "@fairshare/shared";

/** Newest settlement history returned by the balance read (ADR-0016). */
export const MAX_BALANCE_SETTLEMENTS = 200;

function compareIds(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Picks a display row for a principal. The active row wins, then a removed row,
 * then a row already merged into another member; ties break by member id so the
 * response is deterministic.
 */
function memberPreference(member: TripMember): number {
	if (member.removedAt === null && member.mergedIntoMemberId === null) {
		return 0;
	}
	if (member.mergedIntoMemberId === null) {
		return 1;
	}
	return 2;
}

function compareMembers(left: TripMember, right: TripMember): number {
	return (
		memberPreference(left) - memberPreference(right) ||
		compareIds(left.id, right.id)
	);
}

function addCents(
	totals: Map<string, Cents>,
	memberId: string,
	amount: Cents,
): void {
	totals.set(memberId, toCents((totals.get(memberId) ?? ZERO_CENTS) + amount));
}

/** A trip's members resolved to the principals that own each membership. */
export interface TripPeople {
	readonly members: readonly TripMember[];
	readonly memberById: ReadonlyMap<string, TripMember>;
	readonly principalByMember: ReadonlyMap<string, string>;
	readonly representativeByPrincipal: ReadonlyMap<string, TripMember>;
}

function buildTripPeople(
	members: readonly TripMember[],
	principals: readonly TripMemberPrincipal[],
): TripPeople {
	const memberById = new Map(members.map((member) => [member.id, member]));
	const principalByMember = new Map<string, string>();
	const representativeByPrincipal = new Map<string, TripMember>();

	for (const principal of principals) {
		principalByMember.set(principal.memberId, principal.principalId);

		const member = memberById.get(principal.memberId);
		if (member === undefined) {
			throw new Error(`Unknown trip member ${principal.memberId}`);
		}
		const current = representativeByPrincipal.get(principal.principalId);
		if (current === undefined || compareMembers(member, current) < 0) {
			representativeByPrincipal.set(principal.principalId, member);
		}
	}

	return { members, memberById, principalByMember, representativeByPrincipal };
}

/** Loads the member/principal mapping shared by the balance read and writes. */
export async function loadTripPeople(
	db: Database,
	tripId: string,
): Promise<TripPeople> {
	const members = await listTripMembers(db, tripId);
	const principals = await listTripMemberPrincipals(db, [tripId]);
	return buildTripPeople(members, principals);
}

export function representativeForPrincipal(
	people: TripPeople,
	principalId: string,
): TripMember {
	const member = people.representativeByPrincipal.get(principalId);
	if (member === undefined) {
		throw new Error(`No trip member resolves to principal ${principalId}`);
	}
	return member;
}

/**
 * Maps one persisted settlement to its public DTO. Both sides resolve through
 * the effective principal to the same representative the balance members use,
 * so the client can match a history row to a member without seeing principal
 * ids. A historical row whose two members later merge therefore renders as the
 * surviving member on both sides; its zero net effect is still computed by
 * principal.
 */
export function toSettlementSummary(
	settlement: Settlement,
	people: TripPeople,
): SettlementSummary {
	const fromPrincipal = people.principalByMember.get(settlement.fromMemberId);
	if (fromPrincipal === undefined) {
		throw new Error(
			`Settlement ${settlement.id} references unknown member ${settlement.fromMemberId}`,
		);
	}
	const toPrincipal = people.principalByMember.get(settlement.toMemberId);
	if (toPrincipal === undefined) {
		throw new Error(
			`Settlement ${settlement.id} references unknown member ${settlement.toMemberId}`,
		);
	}

	const from = representativeForPrincipal(people, fromPrincipal);
	const to = representativeForPrincipal(people, toPrincipal);

	return {
		id: settlement.id,
		fromMemberId: from.id,
		toMemberId: to.id,
		fromDisplayName: from.displayName,
		toDisplayName: to.displayName,
		amountCents: toCents(settlement.amountCents),
		recordedAt: settlement.recordedAt.toISOString(),
		voidedAt:
			settlement.voidedAt === null ? null : settlement.voidedAt.toISOString(),
	};
}

export interface TripSettlementHistory {
	readonly settlements: SettlementSummary[];
	readonly truncated: boolean;
}

function toSettlementHistory(
	settlements: readonly Settlement[],
	people: TripPeople,
): TripSettlementHistory {
	return {
		settlements: settlements
			.slice(0, MAX_BALANCE_SETTLEMENTS)
			.map((settlement) => toSettlementSummary(settlement, people)),
		truncated: settlements.length > MAX_BALANCE_SETTLEMENTS,
	};
}

/** Loads a trip's settlement history without recomputing receipt balances. */
export async function loadTripSettlementHistory(
	db: Database,
	tripId: string,
): Promise<TripSettlementHistory> {
	const [settlements, people] = await Promise.all([
		listTripSettlements(db, tripId),
		loadTripPeople(db, tripId),
	]);
	return toSettlementHistory(settlements, people);
}

/** Everything the balance read and the settlement write cap need. */
export interface TripLedger {
	readonly trip: Trip;
	readonly people: TripPeople;
	/** Principal-keyed positions after non-voided settlement netting. */
	readonly balances: readonly ParticipantBalance[];
	readonly unclaimedCents: Cents;
	readonly confirmedReceiptCount: number;
	readonly settlements: readonly Settlement[];
}

/**
 * Computes a trip's ledger.
 *
 * Only confirmed receipts contribute: their items, claims, extras, and payment
 * shares are locked at confirmation. Drafts are ignored. Each receipt is split
 * with `splitReceipt` (even item claims, proportional extras, explicit
 * unclaimed bucket); per-member paid/owed amounts are then mapped to stable
 * principals with `listTripMemberPrincipals` + `toPrincipalContributions`.
 * Non-voided settlements are applied to the principal nets (ADR-0016), and
 * `simplifyDebts` produces the outstanding suggested transfers.
 *
 * Settlement history is returned separately and never rewrites receipt, claim,
 * or share data.
 *
 * Throws when stored confirmed data violates its invariants; an invalid balance
 * must fail closed rather than silently mis-attribute money.
 */
export async function loadTripLedger(
	db: Database,
	trip: Trip,
): Promise<TripLedger> {
	const [members, principals, settlements] = await Promise.all([
		listTripMembers(db, trip.id),
		listTripMemberPrincipals(db, [trip.id]),
		listTripSettlements(db, trip.id),
	]);
	const people = buildTripPeople(members, principals);
	const activeMemberIds = members
		.filter((member) => member.removedAt === null)
		.map((member) => member.id);
	const paidByMember = new Map<string, Cents>();
	const owedByMember = new Map<string, Cents>();
	let unclaimedCents = ZERO_CENTS;

	const receipts = await listConfirmedReceiptsForTrip(db, trip.id);
	for (const receipt of receipts) {
		const items = await listReceiptItems(db, receipt.id);
		const claims = await listReceiptItemClaims(db, receipt.id);
		const shares = await listReceiptPaymentShares(db, receipt.id);

		const participantIds = new Set(activeMemberIds);
		for (const claim of claims) {
			participantIds.add(claim.memberId);
		}
		for (const share of shares) {
			participantIds.add(share.memberId);
		}
		if (receipt.createdByMemberId !== null) {
			participantIds.add(receipt.createdByMemberId);
		}

		const claimsByItem: Record<string, string[]> = {};
		for (const claim of claims) {
			const claimants = claimsByItem[claim.itemId];
			if (claimants === undefined) {
				claimsByItem[claim.itemId] = [claim.memberId];
			} else {
				claimants.push(claim.memberId);
			}
		}

		const split = splitReceipt({
			participants: [...participantIds],
			items: items.map((item) => ({
				id: item.id,
				totalCents: toCents(item.totalCents),
			})),
			claims: claimsByItem,
			taxCents: toCents(receipt.taxCents),
			tipCents: toCents(receipt.tipCents),
			serviceChargeCents: toCents(receipt.serviceChargeCents),
			discountCents: toCents(receipt.discountCents),
			expectedTotalCents: toCents(receipt.totalCents),
		});

		if (split.discrepancyCents !== null && split.discrepancyCents !== 0) {
			throw new Error(
				`Confirmed receipt ${receipt.id} no longer reconciles to its total`,
			);
		}

		const paidCents = sumCents(
			shares.map((share) => toCents(share.amountCents)),
		);
		if (paidCents !== toCents(receipt.totalCents)) {
			throw new Error(
				`Confirmed receipt ${receipt.id} payment shares do not match its total`,
			);
		}

		for (const share of shares) {
			addCents(paidByMember, share.memberId, toCents(share.amountCents));
		}
		for (const share of split.participants) {
			addCents(owedByMember, share.participantId, share.totalCents);
		}
		unclaimedCents = toCents(
			unclaimedCents + split.unclaimedItemsCents + split.unclaimedExtrasCents,
		);
	}

	const contributionMemberIds = new Set([
		...paidByMember.keys(),
		...owedByMember.keys(),
	]);
	const contributions = [...contributionMemberIds]
		.sort(compareIds)
		.map((memberId) => ({
			memberId,
			paidCents: paidByMember.get(memberId) ?? ZERO_CENTS,
			owedCents: owedByMember.get(memberId) ?? ZERO_CENTS,
		}));

	const principalContributions = toPrincipalContributions(
		principals.map((principal) => ({
			memberId: principal.memberId,
			principalId: principal.principalId,
		})),
		contributions,
	);

	const settlementInputs: ParticipantSettlement[] = settlements
		.filter((settlement) => settlement.voidedAt === null)
		.map((settlement) => {
			const from = people.principalByMember.get(settlement.fromMemberId);
			const to = people.principalByMember.get(settlement.toMemberId);
			if (from === undefined || to === undefined) {
				throw new Error(
					`Settlement ${settlement.id} references a member outside trip ${trip.id}`,
				);
			}
			return {
				fromParticipantId: from,
				toParticipantId: to,
				amountCents: toCents(settlement.amountCents),
			};
		});

	const balances = applySettlements(
		buildBalances(principalContributions),
		settlementInputs,
	);
	const debt = simplifyDebts(balances);
	if (debt.unallocatedCents !== unclaimedCents) {
		throw new Error(
			"Trip balance does not conserve the unclaimed receipt amounts",
		);
	}

	return {
		trip,
		people,
		balances,
		unclaimedCents,
		confirmedReceiptCount: receipts.length,
		settlements,
	};
}

/** The principal-keyed net position, zero when the principal has none. */
export function netForPrincipal(
	ledger: TripLedger,
	principalId: string,
): number {
	const balance = ledger.balances.find(
		(candidate) => candidate.participantId === principalId,
	);
	return balance?.netCents ?? 0;
}

/**
 * Maps a computed ledger to the public balance DTO. Members are keyed by a
 * representative per-trip member id so the client never sees principal ids; a
 * principal with multiple membership rows gets one representative.
 */
export function toTripBalance(ledger: TripLedger): TripBalance {
	const { balances, people } = ledger;
	const debt = simplifyDebts(balances);
	const settlementHistory = toSettlementHistory(ledger.settlements, people);

	const membersOut: TripBalanceMember[] = balances
		.filter((balance) => {
			const member = representativeForPrincipal(people, balance.participantId);
			return (
				memberPreference(member) === 0 ||
				balance.paidCents !== ZERO_CENTS ||
				balance.owedCents !== ZERO_CENTS ||
				balance.netCents !== 0
			);
		})
		.map((balance) => {
			const member = representativeForPrincipal(people, balance.participantId);
			return {
				memberId: member.id,
				displayName: member.displayName,
				paidCents: toCents(balance.paidCents),
				owedCents: toCents(balance.owedCents),
				netCents: toCents(balance.netCents),
			};
		})
		.sort(
			(left, right) =>
				compareIds(left.displayName, right.displayName) ||
				compareIds(left.memberId, right.memberId),
		);

	const transfers: TripBalanceTransfer[] = debt.transfers.map((transfer) => ({
		fromMemberId: representativeForPrincipal(people, transfer.fromParticipantId)
			.id,
		toMemberId: representativeForPrincipal(people, transfer.toParticipantId).id,
		amountCents: toCents(transfer.amountCents),
	}));

	return {
		tripId: ledger.trip.id,
		currency: ledger.trip.currency,
		members: membersOut,
		transfers,
		unclaimedCents: ledger.unclaimedCents,
		totalPaidCents: sumCents(
			balances.map((balance) => toCents(balance.paidCents)),
		),
		totalOwedCents: sumCents(
			balances.map((balance) => toCents(balance.owedCents)),
		),
		confirmedReceiptCount: ledger.confirmedReceiptCount,
		settlements: settlementHistory.settlements,
		settlementsTruncated: settlementHistory.truncated,
	};
}

/** Computes a trip's current balance, including applied settlements. */
export async function loadTripBalance(
	db: Database,
	trip: Trip,
): Promise<TripBalance> {
	return toTripBalance(await loadTripLedger(db, trip));
}
