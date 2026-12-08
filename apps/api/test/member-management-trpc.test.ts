import type {
	ItemClaimSetResponse,
	ReceiptDetail,
	TripBalance,
	TripDetail,
	TripJoinCodeResponse,
	TripJoinPreviewResponse,
	TripLinkMemberResponse,
	TripMemberInviteCreateResponse,
	TripMemberLinkRequestResolveResponse,
	TripMemberLinkRequestsResponse,
	TripMemberSummary,
	TripRecoveryCandidatesResponse,
} from "@fairshare/shared";
import { describe, expect, test } from "vitest";

import { createTestApp } from "./auth-helpers";
import { createSession, readSuccess, trpcGet, trpcPost } from "./trpc-helpers";

let ipCounter = 80;

function nextIp(): string {
	ipCounter += 1;
	return `192.0.2.${ipCounter % 200}`;
}

async function createTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcPost(app, token, "trip.create", {
			name: "Members trip",
			currency: "EUR",
			hostName: "Host",
		}),
	);
}

async function joinCodeFor(
	app: ReturnType<typeof createTestApp>,
	hostToken: string,
	tripId: string,
): Promise<string> {
	const joinCode = await readSuccess<TripJoinCodeResponse>(
		await trpcGet(app, hostToken, "trip.getJoinCode", { tripId }),
	);
	return joinCode.code;
}

async function joinWithCode(
	app: ReturnType<typeof createTestApp>,
	token: string,
	hostToken: string,
	tripId: string,
	displayName: string,
	linkMemberId?: string,
): Promise<TripDetail> {
	const code = await joinCodeFor(app, hostToken, tripId);
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{
				code,
				displayName,
				...(linkMemberId === undefined ? {} : { linkMemberId }),
			},
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

async function addMember(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	displayName: string,
): Promise<TripMemberSummary> {
	return readSuccess<TripMemberSummary>(
		await trpcPost(app, token, "trip.addMember", { tripId, displayName }),
	);
}

async function createInvite(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	memberId: string,
): Promise<TripMemberInviteCreateResponse> {
	return readSuccess<TripMemberInviteCreateResponse>(
		await trpcPost(app, token, "trip.createMemberInvite", {
			tripId,
			memberId,
		}),
	);
}

async function joinWithInvite(
	app: ReturnType<typeof createTestApp>,
	token: string,
	memberInviteCode: string,
	displayName?: string,
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{
				memberInviteCode,
				...(displayName === undefined ? {} : { displayName }),
			},
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

async function getTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<TripDetail> {
	return readSuccess<TripDetail>(
		await trpcGet(app, token, "trip.get", { tripId }),
	);
}

async function createReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<ReceiptDetail> {
	return readSuccess<ReceiptDetail>(
		await trpcPost(app, token, "receipt.create", {
			tripId,
			items: [
				{
					description: "Dinner",
					quantity: 1,
					unitPriceCents: 2000,
					totalCents: 2000,
				},
			],
			totalCents: 2000,
		}),
	);
}

async function confirmReceipt(
	app: ReturnType<typeof createTestApp>,
	token: string,
	receipt: ReceiptDetail,
): Promise<void> {
	expect(
		(
			await trpcPost(app, token, "receipt.setPaymentShares", {
				receiptId: receipt.id,
				shares: [{ memberId: receipt.viewerMemberId, amountCents: 2000 }],
			})
		).status,
	).toBe(200);
	expect(
		(await trpcPost(app, token, "receipt.confirm", { receiptId: receipt.id }))
			.status,
	).toBe(200);
}

async function assignClaim(
	app: ReturnType<typeof createTestApp>,
	token: string,
	itemId: string,
	memberId: string,
): Promise<Response> {
	return trpcPost(app, token, "claim.assign", {
		itemId,
		memberId,
		claimed: true,
	});
}

describe("placeholder members and invites", () => {
	test("previews only offline members for a valid join code", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinWithCode(app, guest.token, host.token, trip.id, "Guest");
		const alice = await addMember(app, host.token, trip.id, "Alice");
		const bob = await addMember(app, host.token, trip.id, "Bob");
		const code = await joinCodeFor(app, host.token, trip.id);

		const preview = await readSuccess<TripJoinPreviewResponse>(
			await trpcGet(app, outsider.token, "trip.getJoinPreview", { code }),
		);
		expect(preview.tripName).toBe("Members trip");
		expect(preview.placeholders.map((member) => member.memberId)).toEqual([
			alice.memberId,
			bob.memberId,
		]);
		expect(
			(
				await trpcGet(app, outsider.token, "trip.getJoinPreview", {
					code: "ZZZZZZ",
				})
			).status,
		).toBe(404);
	});

	test("lists host-only recovery candidates without hosts or placeholders", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guestA = await createSession(app);
		const guestB = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		const a = await joinWithCode(
			app,
			guestA.token,
			host.token,
			trip.id,
			"Alex",
		);
		const b = await joinWithCode(app, guestB.token, host.token, trip.id, "Bo");
		await addMember(app, host.token, trip.id, "Offline");

		const candidates = await readSuccess<TripRecoveryCandidatesResponse>(
			await trpcGet(app, host.token, "trip.listRecoveryCandidates", {
				tripId: trip.id,
			}),
		);
		expect(candidates.sources.map((member) => member.memberId)).toEqual([
			a.viewerMemberId,
			b.viewerMemberId,
		]);
		expect(candidates.targets.map((member) => member.memberId)).toEqual([
			a.viewerMemberId,
			b.viewerMemberId,
		]);

		expect(
			(
				await trpcGet(app, guestA.token, "trip.listRecoveryCandidates", {
					tripId: trip.id,
				})
			).status,
		).toBe(403);
		expect(
			(
				await trpcGet(app, outsider.token, "trip.listRecoveryCandidates", {
					tripId: trip.id,
				})
			).status,
		).toBe(404);
	});

	test("host adds a placeholder and only the host can manage members", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinWithCode(app, guest.token, host.token, trip.id, "Guest");

		const alice = await addMember(app, host.token, trip.id, "Alice");
		expect(alice).toMatchObject({
			displayName: "Alice",
			isHost: false,
			isPlaceholder: true,
		});

		const detail = await getTrip(app, host.token, trip.id);
		expect(
			detail.members.find((member) => member.memberId === alice.memberId),
		).toMatchObject({ displayName: "Alice", isPlaceholder: true });

		expect(
			(
				await trpcPost(app, guest.token, "trip.addMember", {
					tripId: trip.id,
					displayName: "Mallory",
				})
			).status,
		).toBe(403);
		expect(
			(
				await trpcPost(app, outsider.token, "trip.addMember", {
					tripId: trip.id,
					displayName: "Mallory",
				})
			).status,
		).toBe(404);
	});

	test("a per-member invite links the placeholder and preserves assigned claims", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const recipient = await createSession(app);
		const trip = await createTrip(app, host.token);
		const alice = await addMember(app, host.token, trip.id, "Alice");
		const receipt = await createReceipt(app, host.token, trip.id);
		await confirmReceipt(app, host.token, receipt);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}
		expect(
			(await assignClaim(app, host.token, itemId, alice.memberId)).status,
		).toBe(200);

		expect(
			(
				await trpcPost(app, host.token, "trip.createMemberInvite", {
					tripId: trip.id,
					memberId: trip.viewerMemberId,
				})
			).status,
		).toBe(400);
		expect(
			(
				await trpcPost(app, recipient.token, "trip.createMemberInvite", {
					tripId: trip.id,
					memberId: alice.memberId,
				})
			).status,
		).toBe(404);

		const invite = await createInvite(app, host.token, trip.id, alice.memberId);
		expect(invite.code).toHaveLength(6);
		expect(
			new Date(invite.expiresAt).getTime() - Date.now(),
		).toBeLessThanOrEqual(10 * 60 * 1000);

		const linked = await joinWithInvite(app, recipient.token, invite.code);
		expect(linked.viewerMemberId).toBe(alice.memberId);
		expect(
			linked.members.find((member) => member.memberId === alice.memberId),
		).toMatchObject({ isPlaceholder: false, displayName: "Alice" });

		const claimView = await readSuccess<ReceiptDetail>(
			await trpcGet(app, recipient.token, "receipt.get", {
				receiptId: receipt.id,
			}),
		);
		expect(
			claimView.claims.find((claim) => claim.itemId === itemId),
		).toMatchObject({ memberId: alice.memberId });

		const reused = await trpcPost(
			app,
			recipient.token,
			"trip.join",
			{ memberInviteCode: invite.code, displayName: "Alice" },
			{ "CF-Connecting-IP": nextIp() },
		);
		expect(reused.status).toBe(404);
	});

	test("a claimed guest can be recovered onto a new guest device", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const oldGuest = await createSession(app);
		const newGuest = await createSession(app);
		const account = await createSession(app, {
			isAnonymous: false,
			email: `recovery-${crypto.randomUUID()}@example.com`,
			emailVerified: true,
		});
		const trip = await createTrip(app, host.token);
		const original = await joinWithCode(
			app,
			oldGuest.token,
			host.token,
			trip.id,
			"Alex",
		);
		const accountMember = await joinWithCode(
			app,
			account.token,
			host.token,
			trip.id,
			"Account",
		);

		expect(
			(
				await trpcPost(app, host.token, "trip.createMemberInvite", {
					tripId: trip.id,
					memberId: accountMember.viewerMemberId,
				})
			).status,
		).toBe(400);

		const invite = await createInvite(
			app,
			host.token,
			trip.id,
			original.viewerMemberId,
		);
		const reconnected = await joinWithInvite(app, newGuest.token, invite.code);
		expect(reconnected.viewerMemberId).toBe(original.viewerMemberId);

		expect(
			(await trpcGet(app, oldGuest.token, "trip.get", { tripId: trip.id }))
				.status,
		).toBe(404);
		expect(
			(await trpcGet(app, newGuest.token, "trip.get", { tripId: trip.id }))
				.status,
		).toBe(200);

		expect(
			(
				await trpcPost(
					app,
					newGuest.token,
					"trip.join",
					{ memberInviteCode: invite.code, displayName: "Alex" },
					{ "CF-Connecting-IP": nextIp() },
				)
			).status,
		).toBe(404);
	});

	test("generic-code linking requires host approval and merges claims", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const bob = await addMember(app, host.token, trip.id, "Bob");
		const receipt = await createReceipt(app, host.token, trip.id);
		await confirmReceipt(app, host.token, receipt);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}
		expect(
			(await assignClaim(app, host.token, itemId, bob.memberId)).status,
		).toBe(200);

		const joined = await joinWithCode(
			app,
			guest.token,
			host.token,
			trip.id,
			"Robert",
			bob.memberId,
		);

		const pending = await readSuccess<TripMemberLinkRequestsResponse>(
			await trpcGet(app, host.token, "trip.listMemberLinkRequests", {
				tripId: trip.id,
			}),
		);
		expect(pending.requests).toHaveLength(1);
		expect(pending.requests[0]).toMatchObject({
			placeholderMemberId: bob.memberId,
			requesterMemberId: joined.viewerMemberId,
		});
		expect(
			(
				await trpcGet(app, guest.token, "trip.listMemberLinkRequests", {
					tripId: trip.id,
				})
			).status,
		).toBe(403);

		const requestId = pending.requests[0]?.requestId;
		if (requestId === undefined) {
			throw new Error("Expected a link request");
		}
		const approved = await readSuccess<TripMemberLinkRequestResolveResponse>(
			await trpcPost(app, host.token, "trip.resolveMemberLinkRequest", {
				tripId: trip.id,
				requestId,
				approve: true,
			}),
		);
		expect(approved).toEqual({ requestId, status: "approved" });

		const detail = await getTrip(app, host.token, trip.id);
		expect(
			detail.members.some((member) => member.memberId === bob.memberId),
		).toBe(false);
		expect(
			detail.members.some(
				(member) => member.memberId === joined.viewerMemberId,
			),
		).toBe(true);

		const claimView = await readSuccess<ReceiptDetail>(
			await trpcGet(app, guest.token, "receipt.get", {
				receiptId: receipt.id,
			}),
		);
		expect(
			claimView.claims.find((claim) => claim.itemId === itemId),
		).toMatchObject({ memberId: joined.viewerMemberId });

		expect(
			(
				await trpcPost(app, host.token, "trip.resolveMemberLinkRequest", {
					tripId: trip.id,
					requestId,
					approve: true,
				})
			).status,
		).toBe(409);
	});

	test("an offline placeholder does not block confirmation or balances", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinWithCode(app, guest.token, host.token, trip.id, "Guest");
		const alice = await addMember(app, host.token, trip.id, "Alice");
		const receipt = await createReceipt(app, host.token, trip.id);

		expect(
			(
				await trpcPost(app, host.token, "receipt.setPaymentShares", {
					receiptId: receipt.id,
					shares: [
						{ memberId: trip.viewerMemberId, amountCents: 1000 },
						{ memberId: alice.memberId, amountCents: 1000 },
					],
				})
			).status,
		).toBe(200);
		expect(
			(
				await trpcPost(app, host.token, "receipt.confirm", {
					receiptId: receipt.id,
				})
			).status,
		).toBe(200);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}
		expect(
			(await assignClaim(app, host.token, itemId, alice.memberId)).status,
		).toBe(200);

		// Alice never joins or claims the placeholder; the guest can still use
		// the trip and see the host-assigned balance.
		const balance = await readSuccess<TripBalance>(
			await trpcGet(app, guest.token, "balance.getTrip", {
				tripId: trip.id,
			}),
		);
		expect(balance.confirmedReceiptCount).toBe(1);
		expect(
			balance.members.find((member) => member.memberId === alice.memberId),
		).toMatchObject({
			displayName: "Alice",
			paidCents: 1000,
			owedCents: 2000,
			netCents: -1000,
		});
		expect(
			balance.members.find((member) => member.memberId === trip.viewerMemberId),
		).toMatchObject({ paidCents: 1000, owedCents: 0, netCents: 1000 });
		expect(
			(await getTrip(app, host.token, trip.id)).members.find(
				(member) => member.memberId === alice.memberId,
			),
		).toMatchObject({ isPlaceholder: true });
	});

	test("host merges a placeholder into a member who joined as new", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const joined = await joinWithCode(
			app,
			guest.token,
			host.token,
			trip.id,
			"New member",
		);
		const placeholder = await addMember(app, host.token, trip.id, "Offline");
		const receipt = await createReceipt(app, host.token, trip.id);
		await confirmReceipt(app, host.token, receipt);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}
		expect(
			(await assignClaim(app, host.token, itemId, placeholder.memberId)).status,
		).toBe(200);

		const linked = await readSuccess<TripLinkMemberResponse>(
			await trpcPost(app, host.token, "trip.linkMember", {
				tripId: trip.id,
				sourceMemberId: placeholder.memberId,
				targetMemberId: joined.viewerMemberId,
			}),
		);
		expect(linked.sourceMemberId).toBe(placeholder.memberId);

		const claimView = await readSuccess<ReceiptDetail>(
			await trpcGet(app, guest.token, "receipt.get", {
				receiptId: receipt.id,
			}),
		);
		expect(
			claimView.claims.find((claim) => claim.itemId === itemId),
		).toMatchObject({ memberId: joined.viewerMemberId });
		expect(
			(await getTrip(app, host.token, trip.id)).members.some(
				(member) => member.memberId === placeholder.memberId,
			),
		).toBe(false);
	});

	test("host recovery links an orphaned guest to a new membership", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const orphan = await createSession(app);
		const replacement = await createSession(app);
		const trip = await createTrip(app, host.token);
		const orphanDetail = await joinWithCode(
			app,
			orphan.token,
			host.token,
			trip.id,
			"Alice",
		);
		const newDetail = await joinWithCode(
			app,
			replacement.token,
			host.token,
			trip.id,
			"Alice new",
		);
		const receipt = await createReceipt(app, host.token, trip.id);
		await confirmReceipt(app, host.token, receipt);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}
		expect(
			(await assignClaim(app, host.token, itemId, orphanDetail.viewerMemberId))
				.status,
		).toBe(200);

		expect(
			(
				await trpcPost(app, replacement.token, "trip.linkMember", {
					tripId: trip.id,
					sourceMemberId: orphanDetail.viewerMemberId,
					targetMemberId: newDetail.viewerMemberId,
				})
			).status,
		).toBe(403);

		const linked = await readSuccess<TripLinkMemberResponse>(
			await trpcPost(app, host.token, "trip.linkMember", {
				tripId: trip.id,
				sourceMemberId: orphanDetail.viewerMemberId,
				targetMemberId: newDetail.viewerMemberId,
			}),
		);
		expect(linked).toEqual({
			sourceMemberId: orphanDetail.viewerMemberId,
			targetMemberId: newDetail.viewerMemberId,
		});

		expect(
			(await trpcGet(app, orphan.token, "trip.get", { tripId: trip.id }))
				.status,
		).toBe(404);
		const claimView = await readSuccess<ReceiptDetail>(
			await trpcGet(app, replacement.token, "receipt.get", {
				receiptId: receipt.id,
			}),
		);
		expect(
			claimView.claims.find((claim) => claim.itemId === itemId),
		).toMatchObject({ memberId: newDetail.viewerMemberId });

		const account = await createSession(app, {
			isAnonymous: false,
			email: `account-${crypto.randomUUID()}@example.com`,
			emailVerified: true,
		});
		const accountDetail = await joinWithCode(
			app,
			account.token,
			host.token,
			trip.id,
			"Account member",
		);
		expect(
			(
				await trpcPost(app, host.token, "trip.linkMember", {
					tripId: trip.id,
					sourceMemberId: accountDetail.viewerMemberId,
					targetMemberId: newDetail.viewerMemberId,
				})
			).status,
		).toBe(400);
	});
});

describe("claim assignment", () => {
	test("host assigns and removes claims for another member after confirmation", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinWithCode(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);
		const receipt = await createReceipt(app, host.token, trip.id);
		const itemId = receipt.items[0]?.id;
		if (itemId === undefined) {
			throw new Error("Expected an item");
		}

		const draftAssignment = await assignClaim(
			app,
			host.token,
			itemId,
			guestDetail.viewerMemberId,
		);
		expect(draftAssignment.status).toBe(409);

		await confirmReceipt(app, host.token, receipt);

		const assigned = await readSuccess<ItemClaimSetResponse>(
			await assignClaim(app, host.token, itemId, guestDetail.viewerMemberId),
		);
		expect(assigned).toMatchObject({ claimed: true });

		const repeated = await trpcPost(app, host.token, "claim.assign", {
			itemId,
			memberId: guestDetail.viewerMemberId,
			claimed: true,
		});
		expect(repeated.status).toBe(200);

		const detail = await readSuccess<ReceiptDetail>(
			await trpcGet(app, guest.token, "receipt.get", {
				receiptId: receipt.id,
			}),
		);
		expect(detail.claims).toContainEqual(
			expect.objectContaining({
				itemId,
				memberId: guestDetail.viewerMemberId,
			}),
		);

		expect(
			(
				await trpcPost(app, guest.token, "claim.assign", {
					itemId,
					memberId: trip.viewerMemberId,
					claimed: true,
				})
			).status,
		).toBe(403);
		expect(
			(
				await trpcPost(app, host.token, "claim.assign", {
					itemId,
					memberId: "missing_member",
					claimed: true,
				})
			).status,
		).toBe(400);

		const removed = await readSuccess<ItemClaimSetResponse>(
			await trpcPost(app, host.token, "claim.assign", {
				itemId,
				memberId: guestDetail.viewerMemberId,
				claimed: false,
			}),
		);
		expect(removed).toMatchObject({ claimed: false });
	});
});
