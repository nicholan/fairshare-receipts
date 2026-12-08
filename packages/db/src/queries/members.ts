import { and, asc, eq, isNull, sql } from "drizzle-orm";

import type {
	MemberInvite,
	MemberLinkEvent,
	MemberLinkRequest,
	TripMember,
} from "../schema";
import {
	itemClaims,
	memberInvites,
	memberLinkEvents,
	memberLinkRequests,
	principals,
	receiptPaymentShares,
	receipts,
	tripMembers,
} from "../schema";
import type { Database } from "./identity";

/** Counts every membership row, including placeholders and removed history. */
export async function countTripMembers(
	db: Database,
	tripId: string,
): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`COUNT(*)` })
		.from(tripMembers)
		.where(eq(tripMembers.tripId, tripId));
	return row?.count ?? 0;
}

/**
 * Re-links a claimed guest member to a new principal (host recovery invite).
 * The old principal and its other trips are untouched; its session simply no
 * longer resolves to this member. Returns false if the member disappeared.
 */
export async function relinkTripMemberPrincipal(
	db: Database,
	input: {
		readonly eventId: string;
		readonly tripId: string;
		readonly memberId: string;
		readonly principalId: string;
		readonly actorMemberId: string;
		readonly now: Date;
	},
): Promise<boolean> {
	const [updated] = await db.batch([
		db
			.update(tripMembers)
			.set({ principalId: input.principalId })
			.where(
				and(
					eq(tripMembers.id, input.memberId),
					eq(tripMembers.tripId, input.tripId),
					isNull(tripMembers.removedAt),
					isNull(tripMembers.mergedIntoMemberId),
				),
			)
			.returning({ id: tripMembers.id }),
		db.insert(memberLinkEvents).values({
			id: input.eventId,
			tripId: input.tripId,
			sourceMemberId: input.memberId,
			targetMemberId: input.memberId,
			actorMemberId: input.actorMemberId,
			kind: "recovery",
			createdAt: input.now,
		}),
	]);
	return updated.length > 0;
}

/** Principal kind for each membership; used for host-only recovery options. */
export async function listTripMemberKinds(
	db: Database,
	tripId: string,
): Promise<
	{
		readonly memberId: string;
		readonly principalId: string;
		readonly kind: "guest" | "account";
	}[]
> {
	const rows = await db
		.select({
			memberId: tripMembers.id,
			principalId: tripMembers.principalId,
			kind: principals.kind,
		})
		.from(tripMembers)
		.innerJoin(principals, eq(principals.id, tripMembers.principalId))
		.where(eq(tripMembers.tripId, tripId));
	return rows.flatMap((row) =>
		row.principalId === null
			? []
			: [
					{
						memberId: row.memberId,
						principalId: row.principalId,
						kind: row.kind,
					},
				],
	);
}

/** Loads one membership row in a trip, including placeholders and history. */
export async function getTripMember(
	db: Database,
	input: { readonly tripId: string; readonly memberId: string },
): Promise<TripMember | null> {
	const [row] = await db
		.select()
		.from(tripMembers)
		.where(
			and(
				eq(tripMembers.id, input.memberId),
				eq(tripMembers.tripId, input.tripId),
			),
		)
		.limit(1);
	return row ?? null;
}

/**
 * Creates a host-owned placeholder: a non-authenticating guest principal plus
 * the membership row. The caller generates ids and enforces the per-trip limit.
 */
export async function createPlaceholderMember(
	db: Database,
	input: {
		readonly memberId: string;
		readonly principalId: string;
		readonly tripId: string;
		readonly displayName: string;
		readonly now: Date;
	},
): Promise<TripMember> {
	const [, rows] = await db.batch([
		db.insert(principals).values({
			id: input.principalId,
			kind: "guest",
			createdAt: input.now,
		}),
		db
			.insert(tripMembers)
			.values({
				id: input.memberId,
				tripId: input.tripId,
				principalId: input.principalId,
				displayName: input.displayName,
				isHost: false,
				joinedAt: input.now,
				placeholder: true,
			})
			.returning(),
	]);
	const member = rows[0];
	if (member === undefined) {
		throw new Error("Failed to create placeholder member");
	}
	return member;
}

export interface CreateMemberInviteInput {
	readonly id: string;
	readonly tripId: string;
	readonly memberId: string;
	readonly codeHash: string;
	readonly createdByMemberId: string;
	readonly now: Date;
	readonly expiresAt: Date;
}

/**
 * Revokes any open invite for the member and stores the new hash. The raw token
 * is never persisted.
 */
export async function createMemberInvite(
	db: Database,
	input: CreateMemberInviteInput,
): Promise<MemberInvite> {
	const [, rows] = await db.batch([
		db
			.update(memberInvites)
			.set({ revokedAt: input.now })
			.where(
				and(
					eq(memberInvites.memberId, input.memberId),
					isNull(memberInvites.usedAt),
					isNull(memberInvites.revokedAt),
				),
			),
		db
			.insert(memberInvites)
			.values({
				id: input.id,
				tripId: input.tripId,
				memberId: input.memberId,
				codeHash: input.codeHash,
				createdByMemberId: input.createdByMemberId,
				createdAt: input.now,
				expiresAt: input.expiresAt,
			})
			.returning(),
	]);
	const invite = rows[0];
	if (invite === undefined) {
		throw new Error("Failed to create member invite");
	}
	return invite;
}

export async function findMemberInviteByHash(
	db: Database,
	codeHash: string,
): Promise<MemberInvite | null> {
	const [row] = await db
		.select()
		.from(memberInvites)
		.where(eq(memberInvites.codeHash, codeHash))
		.limit(1);
	return row ?? null;
}

/** Marks an unused invite as consumed; returns false when it was already used. */
export async function markMemberInviteUsed(
	db: Database,
	input: { readonly inviteId: string; readonly now: Date },
): Promise<boolean> {
	const rows = await db
		.update(memberInvites)
		.set({ usedAt: input.now })
		.where(
			and(eq(memberInvites.id, input.inviteId), isNull(memberInvites.usedAt)),
		)
		.returning({ id: memberInvites.id });
	return rows.length > 0;
}

export async function createMemberLinkRequest(
	db: Database,
	input: {
		readonly id: string;
		readonly tripId: string;
		readonly placeholderMemberId: string;
		readonly requesterMemberId: string;
		readonly now: Date;
	},
): Promise<MemberLinkRequest> {
	const [row] = await db
		.insert(memberLinkRequests)
		.values({
			id: input.id,
			tripId: input.tripId,
			placeholderMemberId: input.placeholderMemberId,
			requesterMemberId: input.requesterMemberId,
			createdAt: input.now,
		})
		.returning();
	if (row === undefined) {
		throw new Error("Failed to create member link request");
	}
	return row;
}

export async function findPendingMemberLinkRequest(
	db: Database,
	input: {
		readonly tripId: string;
		readonly placeholderMemberId: string;
		readonly requesterMemberId: string;
	},
): Promise<MemberLinkRequest | null> {
	const [row] = await db
		.select()
		.from(memberLinkRequests)
		.where(
			and(
				eq(memberLinkRequests.tripId, input.tripId),
				eq(memberLinkRequests.placeholderMemberId, input.placeholderMemberId),
				eq(memberLinkRequests.requesterMemberId, input.requesterMemberId),
				eq(memberLinkRequests.status, "pending"),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function getMemberLinkRequest(
	db: Database,
	input: { readonly tripId: string; readonly requestId: string },
): Promise<MemberLinkRequest | null> {
	const [row] = await db
		.select()
		.from(memberLinkRequests)
		.where(
			and(
				eq(memberLinkRequests.id, input.requestId),
				eq(memberLinkRequests.tripId, input.tripId),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function listPendingMemberLinkRequests(
	db: Database,
	tripId: string,
): Promise<MemberLinkRequest[]> {
	return db
		.select()
		.from(memberLinkRequests)
		.where(
			and(
				eq(memberLinkRequests.tripId, tripId),
				eq(memberLinkRequests.status, "pending"),
			),
		)
		.orderBy(asc(memberLinkRequests.createdAt), asc(memberLinkRequests.id));
}

/** Records a host decision without linking; used for denials. */
export async function resolveMemberLinkRequest(
	db: Database,
	input: {
		readonly requestId: string;
		readonly status: "approved" | "denied";
		readonly resolvedByMemberId: string;
		readonly now: Date;
	},
): Promise<boolean> {
	const rows = await db
		.update(memberLinkRequests)
		.set({
			status: input.status,
			resolvedAt: input.now,
			resolvedByMemberId: input.resolvedByMemberId,
		})
		.where(
			and(
				eq(memberLinkRequests.id, input.requestId),
				eq(memberLinkRequests.status, "pending"),
			),
		)
		.returning({ id: memberLinkRequests.id });
	return rows.length > 0;
}

/**
 * Links a placeholder to an existing principal by reassigning the membership
 * row (invite-token join with no existing member row). Financial references and
 * the member id are preserved; the synthetic principal is removed.
 */
export async function linkPlaceholderToPrincipal(
	db: Database,
	input: {
		readonly eventId: string;
		readonly tripId: string;
		readonly placeholderMemberId: string;
		readonly principalId: string;
		readonly placeholderPrincipalId: string;
		readonly actorMemberId: string;
		readonly now: Date;
		readonly requestId?: string;
	},
): Promise<boolean> {
	const [updated] = await db.batch([
		db
			.update(tripMembers)
			.set({ principalId: input.principalId, placeholder: false })
			.where(
				and(
					eq(tripMembers.id, input.placeholderMemberId),
					eq(tripMembers.tripId, input.tripId),
					eq(tripMembers.placeholder, true),
				),
			)
			.returning({ id: tripMembers.id }),
		db
			.delete(principals)
			.where(eq(principals.id, input.placeholderPrincipalId)),
		db.insert(memberLinkEvents).values({
			id: input.eventId,
			tripId: input.tripId,
			sourceMemberId: input.placeholderMemberId,
			targetMemberId: input.placeholderMemberId,
			actorMemberId: input.actorMemberId,
			kind: "invite",
			createdAt: input.now,
		}),
		db
			.update(memberLinkRequests)
			.set({
				status: "approved",
				resolvedAt: input.now,
				resolvedByMemberId: input.actorMemberId,
			})
			.where(eq(memberLinkRequests.id, input.requestId ?? "")),
	]);
	return updated.length > 0;
}

export interface MergeTripMembersInput {
	readonly eventId: string;
	readonly tripId: string;
	readonly sourceMemberId: string;
	readonly targetMemberId: string;
	readonly actorMemberId: string;
	readonly kind: MemberLinkEvent["kind"];
	readonly now: Date;
	readonly requestId?: string;
}

/**
 * Merges a placeholder/orphan membership into an existing membership in one D1
 * batch: claims are deduped, payment shares summed, receipt-creator authority
 * moved, the source row marked merged, and the link audited.
 */
export async function mergeTripMembers(
	db: Database,
	input: MergeTripMembersInput,
): Promise<void> {
	const [source] = await db
		.select()
		.from(tripMembers)
		.where(
			and(
				eq(tripMembers.id, input.sourceMemberId),
				eq(tripMembers.tripId, input.tripId),
			),
		)
		.limit(1);
	if (source === undefined) {
		throw new Error("Source member not found for merge");
	}

	const sourceClaims = await db
		.select()
		.from(itemClaims)
		.where(eq(itemClaims.memberId, input.sourceMemberId));
	const sourceShares = await db
		.select()
		.from(receiptPaymentShares)
		.where(eq(receiptPaymentShares.memberId, input.sourceMemberId));
	const targetShares = await db
		.select()
		.from(receiptPaymentShares)
		.where(eq(receiptPaymentShares.memberId, input.targetMemberId));
	const targetShareByReceipt = new Map(
		targetShares.map((share) => [share.receiptId, share.amountCents]),
	);

	const statements = [
		...sourceClaims.map((claim) =>
			db
				.insert(itemClaims)
				.values({
					itemId: claim.itemId,
					memberId: input.targetMemberId,
					createdAt: claim.createdAt,
				})
				.onConflictDoNothing(),
		),
		...sourceShares.map((share) => {
			const existing = targetShareByReceipt.get(share.receiptId);
			if (existing === undefined) {
				return db.insert(receiptPaymentShares).values({
					receiptId: share.receiptId,
					memberId: input.targetMemberId,
					amountCents: share.amountCents,
				});
			}
			return db
				.update(receiptPaymentShares)
				.set({ amountCents: existing + share.amountCents })
				.where(
					and(
						eq(receiptPaymentShares.receiptId, share.receiptId),
						eq(receiptPaymentShares.memberId, input.targetMemberId),
					),
				);
		}),
		db.delete(itemClaims).where(eq(itemClaims.memberId, input.sourceMemberId)),
		db
			.delete(receiptPaymentShares)
			.where(eq(receiptPaymentShares.memberId, input.sourceMemberId)),
		db
			.update(receipts)
			.set({ createdByMemberId: input.targetMemberId })
			.where(eq(receipts.createdByMemberId, input.sourceMemberId)),
		db
			.update(tripMembers)
			.set({
				mergedIntoMemberId: input.targetMemberId,
				isHost: false,
				placeholder: false,
				removedAt: input.now,
			})
			.where(eq(tripMembers.id, input.sourceMemberId)),
		db
			.update(tripMembers)
			.set({
				isHost: sql`${tripMembers.isHost} OR ${source.isHost ? 1 : 0}`,
			})
			.where(eq(tripMembers.id, input.targetMemberId)),
		db.insert(memberLinkEvents).values({
			id: input.eventId,
			tripId: input.tripId,
			sourceMemberId: input.sourceMemberId,
			targetMemberId: input.targetMemberId,
			actorMemberId: input.actorMemberId,
			kind: input.kind,
			createdAt: input.now,
		}),
		db
			.update(memberLinkRequests)
			.set({
				status: "approved",
				resolvedAt: input.now,
				resolvedByMemberId: input.actorMemberId,
			})
			.where(eq(memberLinkRequests.id, input.requestId ?? "")),
	];

	// The statement list is dynamic (claims/shares), so it is an array rather
	// than a statically sized tuple. The non-empty check narrows it to the
	// non-empty tuple that `Database.batch` requires.
	const [firstStatement, ...restStatements] = statements;
	if (firstStatement === undefined) {
		throw new Error("A member merge needs at least one statement");
	}
	await db.batch([firstStatement, ...restStatements]);
}
