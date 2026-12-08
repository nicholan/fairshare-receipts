import { type Cents, toCents } from "./money";

export interface ContributionInput {
	/**
	 * Stable person identifier, normally a principal id. Do not use a per-trip
	 * `trip_members.id` here: the same person has a different member id in every
	 * trip, so cross-trip aggregation would not net their balances.
	 */
	readonly participantId: string;
	/** What this participant actually paid towards the trip. */
	readonly paidCents: Cents;
	/** What this participant consumed in the trip. */
	readonly owedCents: Cents;
}

export interface ParticipantBalance extends ContributionInput {
	/** Positive means the participant is owed money, negative means they owe. */
	readonly netCents: number;
}

/**
 * Resolves a per-trip `trip_members.id` to the stable principal that owns that
 * membership. A person can have a different member id in every trip.
 */
export interface MemberPrincipalLink {
	readonly memberId: string;
	readonly principalId: string;
}

/** `paid`/`owed` amounts recorded against one per-trip membership id. */
export interface MemberContributionInput {
	readonly memberId: string;
	readonly paidCents: Cents;
	readonly owedCents: Cents;
}

export interface Transfer {
	readonly fromParticipantId: string;
	readonly toParticipantId: string;
	readonly amountCents: Cents;
}

export interface DebtSummary {
	readonly transfers: readonly Transfer[];
	/**
	 * Money that cannot be settled yet, e.g. unclaimed items or a receipt that
	 * has not been fully apportioned. Positive means creditors are still owed
	 * this much by nobody.
	 */
	readonly unallocatedCents: number;
}

export function buildBalances(
	contributions: readonly ContributionInput[],
): ParticipantBalance[] {
	const seen = new Set<string>();
	const balances: ParticipantBalance[] = [];

	for (const contribution of contributions) {
		if (seen.has(contribution.participantId)) {
			throw new RangeError(
				`Duplicate participant id: ${contribution.participantId}`,
			);
		}
		seen.add(contribution.participantId);

		const paidCents = toCents(contribution.paidCents);
		const owedCents = toCents(contribution.owedCents);

		balances.push({
			participantId: contribution.participantId,
			paidCents,
			owedCents,
			netCents: paidCents - owedCents,
		});
	}

	return balances;
}

/** One recorded payment between two principals (ADR-0016). */
export interface ParticipantSettlement {
	readonly fromParticipantId: string;
	readonly toParticipantId: string;
	readonly amountCents: Cents;
}

/**
 * Applies recorded settlements to principal-keyed balances.
 *
 * A payer's net moves toward zero by the paid amount and the payee's net moves
 * down by the received amount. `paidCents` and `owedCents` remain the
 * receipt-derived attribution, so the caller can still explain why a position
 * exists; only `netCents` becomes the outstanding amount.
 *
 * The caller must exclude voided rows and enforce the per-write recording cap.
 * This function validates only the shape of the ledger: positive amounts, two
 * known and distinct participants. Settlement deltas sum to zero, so the total
 * net — including `simplifyDebts`'s unallocated bucket — is conserved.
 *
 * @throws RangeError for an unknown participant, a self-settlement, or a
 * non-positive amount.
 */
export function applySettlements(
	balances: readonly ParticipantBalance[],
	settlements: readonly ParticipantSettlement[],
): ParticipantBalance[] {
	const known = new Set(balances.map((balance) => balance.participantId));
	const deltas = new Map<string, number>();

	for (const settlement of settlements) {
		if (settlement.fromParticipantId === settlement.toParticipantId) {
			throw new RangeError(
				`A settlement cannot be between the same participant: ${settlement.fromParticipantId}`,
			);
		}
		if (
			!known.has(settlement.fromParticipantId) ||
			!known.has(settlement.toParticipantId)
		) {
			throw new RangeError(
				`Settlement references an unknown participant: ${settlement.fromParticipantId} -> ${settlement.toParticipantId}`,
			);
		}

		const amount = toCents(settlement.amountCents);
		if (amount <= 0) {
			throw new RangeError("A settlement amount must be positive");
		}

		deltas.set(
			settlement.fromParticipantId,
			(deltas.get(settlement.fromParticipantId) ?? 0) + amount,
		);
		deltas.set(
			settlement.toParticipantId,
			(deltas.get(settlement.toParticipantId) ?? 0) - amount,
		);
	}

	return balances.map((balance) => ({
		...balance,
		netCents: toCents(
			balance.netCents + (deltas.get(balance.participantId) ?? 0),
		),
	}));
}

interface OpenBalance {
	participantId: string;
	remaining: number;
}

/**
 * Locale-independent ordering so transfer order is stable across runtimes.
 * `localeCompare` depends on host ICU data and the process language.
 */
function compareParticipantIds(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Greedy max-creditor/max-debtor matching. Produces at most n-1 transfers for
 * n participants and is deterministic (amounts then participant id in
 * codepoint order).
 */
export function simplifyDebts(
	balances: readonly ParticipantBalance[],
): DebtSummary {
	const creditors: OpenBalance[] = [];
	const debtors: OpenBalance[] = [];
	let unallocatedCents = 0;

	for (const balance of balances) {
		unallocatedCents += balance.netCents;
		if (balance.netCents > 0) {
			creditors.push({
				participantId: balance.participantId,
				remaining: balance.netCents,
			});
		} else if (balance.netCents < 0) {
			debtors.push({
				participantId: balance.participantId,
				remaining: -balance.netCents,
			});
		}
	}

	const byRemaining = (left: OpenBalance, right: OpenBalance) =>
		right.remaining - left.remaining ||
		compareParticipantIds(left.participantId, right.participantId);

	creditors.sort(byRemaining);
	debtors.sort(byRemaining);

	const transfers: Transfer[] = [];
	let creditorIndex = 0;
	let debtorIndex = 0;

	while (creditorIndex < creditors.length && debtorIndex < debtors.length) {
		const creditor = creditors[creditorIndex];
		const debtor = debtors[debtorIndex];

		if (creditor === undefined || debtor === undefined) {
			break;
		}

		const amount = Math.min(creditor.remaining, debtor.remaining);

		if (amount > 0) {
			transfers.push({
				fromParticipantId: debtor.participantId,
				toParticipantId: creditor.participantId,
				amountCents: toCents(amount),
			});
		}

		creditor.remaining -= amount;
		debtor.remaining -= amount;

		if (creditor.remaining === 0) {
			creditorIndex += 1;
		}
		if (debtor.remaining === 0) {
			debtorIndex += 1;
		}
	}

	return { transfers, unallocatedCents };
}

/**
 * Aggregates contributions across several trips before simplifying, which is
 * what minimises the number of real-world bank transfers overall.
 *
 * `participantId` must be stable across trips (a principal/person id). The API
 * layer is responsible for mapping each trip's member ids to that stable key;
 * passing `trip_members.id` values would defeat the aggregation.
 */
export function simplifyAcrossTrips(
	trips: readonly (readonly ContributionInput[])[],
): DebtSummary {
	const totals = new Map<string, { paid: number; owed: number }>();

	for (const trip of trips) {
		for (const contribution of trip) {
			const current = totals.get(contribution.participantId) ?? {
				paid: 0,
				owed: 0,
			};
			current.paid += contribution.paidCents;
			current.owed += contribution.owedCents;
			totals.set(contribution.participantId, current);
		}
	}

	const contributions: ContributionInput[] = [];
	for (const [participantId, value] of totals) {
		contributions.push({
			participantId,
			paidCents: toCents(value.paid),
			owedCents: toCents(value.owed),
		});
	}

	return simplifyDebts(buildBalances(contributions));
}

/**
 * Rewrites member-keyed contributions as principal-keyed contributions.
 *
 * A person has a different `trip_members.id` in every trip, so balances must be
 * keyed by the stable principal before aggregation (ADR-0004). Multiple
 * membership rows for the same principal (including across trips) are summed;
 * duplicate contributions for the same member are also summed. Every linked
 * principal is returned, including one with no contributions, so a member who
 * paid and owes nothing is still represented. Unknown members and duplicate
 * member links are rejected instead of being silently dropped, because either
 * would corrupt a balance.
 *
 * Paid and owed amounts must be non-negative integer cents; a negative value is
 * rejected rather than netted as an implicit adjustment.
 *
 * Only EUR contributions may reach this function: ADR-0006 constrains persisted
 * trips to EUR, and no currency conversion policy exists.
 *
 * @throws RangeError for unknown members, duplicate member links, negative
 * amounts, or non-integer/non-safe amounts.
 */
export function toPrincipalContributions(
	members: readonly MemberPrincipalLink[],
	contributions: readonly MemberContributionInput[],
): ContributionInput[] {
	const principalByMember = new Map<string, string>();
	for (const member of members) {
		if (principalByMember.has(member.memberId)) {
			throw new RangeError(`Duplicate member link: ${member.memberId}`);
		}
		principalByMember.set(member.memberId, member.principalId);
	}

	const totals = new Map<string, { paid: number; owed: number }>();
	for (const principalId of principalByMember.values()) {
		if (!totals.has(principalId)) {
			totals.set(principalId, { paid: 0, owed: 0 });
		}
	}

	for (const contribution of contributions) {
		const principalId = principalByMember.get(contribution.memberId);
		if (principalId === undefined) {
			throw new RangeError(
				`Contribution references unknown member: ${contribution.memberId}`,
			);
		}

		const paidCents = toCents(contribution.paidCents);
		const owedCents = toCents(contribution.owedCents);
		if (paidCents < 0 || owedCents < 0) {
			throw new RangeError(
				`Contribution for member ${contribution.memberId} must be non-negative`,
			);
		}

		const current = totals.get(principalId);
		if (current === undefined) {
			throw new Error(`Unmapped principal: ${principalId}`);
		}
		current.paid += paidCents;
		current.owed += owedCents;
	}

	return [...totals.entries()]
		.sort(([left], [right]) => compareParticipantIds(left, right))
		.map(([principalId, total]) => ({
			participantId: principalId,
			paidCents: toCents(total.paid),
			owedCents: toCents(total.owed),
		}));
}
