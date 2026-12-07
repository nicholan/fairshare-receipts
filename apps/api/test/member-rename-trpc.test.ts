import type {
	TripDetail,
	TripJoinCodeResponse,
	TripMemberRenameResponse,
} from "@fairshare/shared";
import { describe, expect, test } from "vitest";

import { createTestApp } from "./auth-helpers";
import {
	createSession,
	readSuccess,
	readTrpcError,
	trpcGet,
	trpcPost,
} from "./trpc-helpers";

let ipCounter = 60;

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
			name: "Rename trip",
			currency: "EUR",
			hostName: "Host",
		}),
	);
}

async function joinTrip(
	app: ReturnType<typeof createTestApp>,
	token: string,
	hostToken: string,
	tripId: string,
	displayName: string,
): Promise<TripDetail> {
	const joinCode = await readSuccess<TripJoinCodeResponse>(
		await trpcGet(app, hostToken, "trip.getJoinCode", { tripId }),
	);
	return readSuccess<TripDetail>(
		await trpcPost(
			app,
			token,
			"trip.join",
			{ code: joinCode.code, displayName },
			{ "CF-Connecting-IP": nextIp() },
		),
	);
}

function renameMember(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
	memberId: string,
	displayName: string,
): Promise<Response> {
	return trpcPost(app, token, "trip.renameMember", {
		tripId,
		memberId,
		displayName,
	});
}

describe("trip.renameMember", () => {
	test("lets the host rename a member and the member rename themself", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const trip = await createTrip(app, host.token);
		const guestDetail = await joinTrip(
			app,
			guest.token,
			host.token,
			trip.id,
			"Guest",
		);

		const hostRename = await renameMember(
			app,
			host.token,
			trip.id,
			guestDetail.viewerMemberId,
			"  Alex  ",
		);
		expect(hostRename.status).toBe(200);
		expect(await readSuccess<TripMemberRenameResponse>(hostRename)).toEqual({
			memberId: guestDetail.viewerMemberId,
			displayName: "Alex",
		});

		const guestRename = await renameMember(
			app,
			guest.token,
			trip.id,
			guestDetail.viewerMemberId,
			"Alexandra",
		);
		expect(guestRename.status).toBe(200);

		const tripAfter = await readSuccess<TripDetail>(
			await trpcGet(app, host.token, "trip.get", { tripId: trip.id }),
		);
		expect(
			tripAfter.members.find(
				(member) => member.memberId === guestDetail.viewerMemberId,
			)?.displayName,
		).toBe("Alexandra");
	});

	test("rejects renaming another member and outsider access", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const guest = await createSession(app);
		const outsider = await createSession(app);
		const trip = await createTrip(app, host.token);
		await joinTrip(app, guest.token, host.token, trip.id, "Guest");

		const denied = await renameMember(
			app,
			guest.token,
			trip.id,
			trip.viewerMemberId,
			"Not the host",
		);
		expect(denied.status).toBe(403);
		expect((await readTrpcError(denied)).error.data.apiError?.code).toBe(
			"forbidden",
		);

		const outsiderRename = await renameMember(
			app,
			outsider.token,
			trip.id,
			trip.viewerMemberId,
			"Outsider",
		);
		expect(outsiderRename.status).toBe(404);

		const missingMember = await renameMember(
			app,
			host.token,
			trip.id,
			"missing_member",
			"Nobody",
		);
		expect(missingMember.status).toBe(404);
	});

	test("validates the display name", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const trip = await createTrip(app, host.token);

		expect(
			(await renameMember(app, host.token, trip.id, trip.viewerMemberId, "   "))
				.status,
		).toBe(400);
		expect(
			(
				await renameMember(
					app,
					host.token,
					trip.id,
					trip.viewerMemberId,
					"x".repeat(41),
				)
			).status,
		).toBe(400);
	});
});
