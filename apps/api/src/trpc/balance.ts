import {
	type Database,
	hasTripSettlements,
	listConfirmedReceiptsForTrip,
	listReceiptItemClaims,
	listReceiptItems,
	listReceiptPaymentShares,
	listTripMemberPrincipals,
	listTripMembers,
	type Trip,
	type TripMember,
} from "@fairshare/db";
import {
	buildBalances,
	type Cents,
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

/**
 * Computes a trip's receipt-derived balances.
 *
 * Only confirmed receipts contribute: their items, claims, extras, and payment
 * shares are locked at confirmation. Drafts are ignored. Each receipt is split
 * with `splitReceipt` (even item claims, proportional extras, explicit
 * unclaimed bucket); per-member paid/owed amounts are then mapped to stable
 * principals with `listTripMemberPrincipals` + `toPrincipalContributions`, and
 * `simplifyDebts` produces the suggested transfers.
 *
 * The response keys balances by a representative per-trip member id so the
 * client never sees principal ids. A principal with multiple membership rows
 * (guest→account merge or an unresolved conflict) gets one representative.
 *
 * Throws when stored confirmed data violates its invariants; an invalid balance
 * must fail closed rather than silently mis-attribute money.
 */
export async function loadTripBalance(
	db: Database,
	trip: Trip,
): Promise<TripBalance> {
	const members = await listTripMembers(db, trip.id);
	const memberById = new Map(members.map((member) => [member.id, member]));
	const principals = await listTripMemberPrincipals(db, [trip.id]);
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
	const balances = buildBalances(principalContributions);
	const debt = simplifyDebts(balances);
	if (debt.unallocatedCents !== unclaimedCents) {
		throw new Error(
			"Trip balance does not conserve the unclaimed receipt amounts",
		);
	}

	const representativeByPrincipal = new Map<string, TripMember>();
	for (const principal of principals) {
		const member = memberById.get(principal.memberId);
		if (member === undefined) {
			throw new Error(`Unknown trip member ${principal.memberId}`);
		}
		const current = representativeByPrincipal.get(principal.principalId);
		if (current === undefined || compareMembers(member, current) < 0) {
			representativeByPrincipal.set(principal.principalId, member);
		}
	}

	function representative(principalId: string): TripMember {
		const member = representativeByPrincipal.get(principalId);
		if (member === undefined) {
			throw new Error(`No trip member resolves to principal ${principalId}`);
		}
		return member;
	}

	const membersOut: TripBalanceMember[] = balances
		.filter((balance) => {
			const member = representative(balance.participantId);
			return (
				memberPreference(member) === 0 ||
				balance.paidCents !== ZERO_CENTS ||
				balance.owedCents !== ZERO_CENTS ||
				balance.netCents !== 0
			);
		})
		.map((balance) => {
			const member = representative(balance.participantId);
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
		fromMemberId: representative(transfer.fromParticipantId).id,
		toMemberId: representative(transfer.toParticipantId).id,
		amountCents: toCents(transfer.amountCents),
	}));

	return {
		tripId: trip.id,
		currency: trip.currency,
		members: membersOut,
		transfers,
		unclaimedCents,
		totalPaidCents: sumCents(
			balances.map((balance) => toCents(balance.paidCents)),
		),
		totalOwedCents: sumCents(
			balances.map((balance) => toCents(balance.owedCents)),
		),
		confirmedReceiptCount: receipts.length,
		settlementsRecorded: await hasTripSettlements(db, trip.id),
	};
}
