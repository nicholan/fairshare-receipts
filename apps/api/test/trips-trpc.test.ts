import { env } from "cloudflare:test";
import * as schema from "@fairshare/db";
import {
	createGuestPrincipal,
	type Database,
	tripMembers,
	trips,
} from "@fairshare/db";
import {
	joinCodeSchema,
	type TripDetail,
	type TripJoinCodeResponse,
	type TripListResponse,
} from "@fairshare/shared";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { describe, expect, test } from "vitest";

import { createAppServices } from "../src/trpc/services";
import {
	createTestApp,
	exchangeRequest,
	readError,
	readExchange,
	requireSessionIdCookie,
	requireToken,
	signSupabaseToken,
} from "./auth-helpers";

const fixedNow = new Date("2026-12-05T10:00:00.000Z");

function makeDb(): Database {
	return drizzle(env.DB, { schema });
}

interface TestSession {
	readonly token: string;
	readonly principalId: string;
}

async function createSession(
	app: ReturnType<typeof createTestApp>,
): Promise<TestSession> {
	const response = await app.request(
		"/auth/exchange",
		exchangeRequest(await signSupabaseToken()).init,
		env,
	);
	expect(response.status).toBe(200);
	const body = await readExchange(response);
	return { token: requireToken(body), principalId: body.principal.id };
}

async function trpcGet(
	app: ReturnType<typeof createTestApp>,
	token: string,
	path: string,
	input?: unknown,
): Promise<Response> {
	const query =
		input === undefined
			? ""
			: `?input=${encodeURIComponent(JSON.stringify(input))}`;
	return app.request(
		`/trpc/${path}${query}`,
		{ headers: { Authorization: `Bearer ${token}` } },
		env,
	);
}

async function trpcPost(
	app: ReturnType<typeof createTestApp>,
	token: string,
	path: string,
	input: unknown,
	headers: Record<string, string> = {},
): Promise<Response> {
	return app.request(
		`/trpc/${path}`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${token}`,
				...headers,
			},
			body: JSON.stringify(input),
		},
		env,
	);
}

async function readSuccess<T>(response: Response): Promise<T> {
	const body = (await response.json()) as {
		result?: { data?: unknown };
	};
	if (body.result?.data === undefined) {
		throw new Error(`Expected a tRPC success response, got ${response.status}`);
	}
	return body.result.data as T;
}

interface TrpcErrorResponse {
	readonly error: {
		readonly message: string;
		readonly data: {
			readonly code: string;
			readonly httpStatus: number;
			readonly apiError?: {
				readonly code: string;
				readonly message: string;
				readonly retryAfterSeconds?: number;
			};
		};
	};
}

async function readTrpcError(response: Response): Promise<TrpcErrorResponse> {
	return (await response.json()) as TrpcErrorResponse;
}

async function getJoinCode(
	app: ReturnType<typeof createTestApp>,
	token: string,
	tripId: string,
): Promise<Response> {
	return trpcGet(app, token, "trip.getJoinCode", { tripId });
}

describe("tRPC trip API", () => {
	test("requires a local session", async () => {
		const app = createTestApp();
		const response = await app.request("/trpc/trip.list", {}, env);
		expect(response.status).toBe(401);
		const body = await readTrpcError(response);
		expect(body.error.data.apiError).toEqual({
			code: "unauthorized",
			message: "Authentication required",
		});
	});

	test("creates the trip and host membership from the session", async () => {
		const app = createTestApp();
		const session = await createSession(app);
		const response = await trpcPost(app, session.token, "trip.create", {
			name: "  Lisbon trip  ",
			currency: "EUR",
			hostName: "  Ana  ",
		});
		expect(response.status).toBe(200);
		const detail = await readSuccess<TripDetail>(response);
		expect(detail).toMatchObject({
			name: "Lisbon trip",
			currency: "EUR",
			members: [{ displayName: "Ana", isHost: true }],
		});
		expect(detail.viewerMemberId).toBe(detail.members[0]?.memberId);

		const db = makeDb();
		const [trip] = await db.select().from(trips).where(eq(trips.id, detail.id));
		expect(trip).toBeDefined();
		expect(v.safeParse(joinCodeSchema, trip?.joinCode).success).toBe(true);

		const [host] = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.tripId, detail.id));
		expect(host?.principalId).toBe(session.principalId);
		expect(host?.isHost).toBe(true);
		expect(host?.removedAt).toBeNull();

		// The join code is stored but not part of the response payload.
		expect(JSON.stringify(detail)).not.toContain("joinCode");
		expect(JSON.stringify(detail)).not.toContain("principalId");
		expect(JSON.stringify(detail)).not.toContain("imageKey");
	});

	test("rejects legacy invite placeholders instead of silently dropping them", async () => {
		const app = createTestApp();
		const session = await createSession(app);
		const response = await trpcPost(app, session.token, "trip.create", {
			name: "Lisbon trip",
			currency: "EUR",
			hostName: "Ana",
			participantNames: ["Bo"],
		});
		expect(response.status).toBe(400);
		const body = await readTrpcError(response);
		expect(body.error.data.apiError?.code).toBe("bad_request");
		expect(body.error.message).toBe("Request is invalid");
		expect(JSON.stringify(body)).not.toContain("participantNames");
		expect(JSON.stringify(body)).not.toContain("stack");
		expect(JSON.stringify(body)).not.toContain("Expected");
	});

	test("lists only the caller's active trips", async () => {
		const app = createTestApp();
		const alice = await createSession(app);
		const bob = await createSession(app);

		const aliceResponse = await trpcPost(app, alice.token, "trip.create", {
			name: "Alice trip",
			currency: "EUR",
			hostName: "Alice",
		});
		const aliceTrip = await readSuccess<TripDetail>(aliceResponse);

		const bobResponse = await trpcPost(app, bob.token, "trip.create", {
			name: "Bob trip",
			currency: "EUR",
			hostName: "Bob",
		});
		await readSuccess<TripDetail>(bobResponse);

		const listResponse = await trpcGet(app, alice.token, "trip.list");
		expect(listResponse.status).toBe(200);
		const list = await readSuccess<TripListResponse>(listResponse);
		expect(list.trips.map((trip) => trip.id)).toEqual([aliceTrip.id]);

		const db = makeDb();
		await db
			.update(tripMembers)
			.set({ removedAt: fixedNow })
			.where(
				and(
					eq(tripMembers.tripId, aliceTrip.id),
					eq(tripMembers.principalId, alice.principalId),
				),
			);

		const removedList = await readSuccess<TripListResponse>(
			await trpcGet(app, alice.token, "trip.list"),
		);
		expect(removedList.trips).toEqual([]);

		const removedDetail = await trpcGet(app, alice.token, "trip.get", {
			tripId: aliceTrip.id,
		});
		expect(removedDetail.status).toBe(404);
	});

	test("returns the same not-found response for non-members and missing trips", async () => {
		const app = createTestApp();
		const alice = await createSession(app);
		const bob = await createSession(app);
		const created = await readSuccess<TripDetail>(
			await trpcPost(app, alice.token, "trip.create", {
				name: "Alice trip",
				currency: "EUR",
				hostName: "Alice",
			}),
		);

		const outsider = await trpcGet(app, bob.token, "trip.get", {
			tripId: created.id,
		});
		const missing = await trpcGet(app, bob.token, "trip.get", {
			tripId: "missing_trip",
		});

		expect(outsider.status).toBe(404);
		expect(missing.status).toBe(404);
		const outsiderBody = await readTrpcError(outsider);
		const missingBody = await readTrpcError(missing);
		expect(outsiderBody.error.data.apiError).toEqual(
			missingBody.error.data.apiError,
		);
		expect(outsiderBody.error.data.apiError).toEqual({
			code: "not_found",
			message: "Trip not found",
		});
	});

	test("removes removed members from the detail and lists active members", async () => {
		const app = createTestApp();
		const alice = await createSession(app);
		const created = await readSuccess<TripDetail>(
			await trpcPost(app, alice.token, "trip.create", {
				name: "Alice trip",
				currency: "EUR",
				hostName: "Alice",
			}),
		);

		const db = makeDb();
		const guest = await createGuestPrincipal(db, {
			id: "guest_removed",
			now: fixedNow,
		});
		await db.insert(tripMembers).values({
			id: "member_removed",
			tripId: created.id,
			principalId: guest.id,
			displayName: "Removed",
			isHost: false,
			joinedAt: fixedNow,
			removedAt: fixedNow,
		});

		const detailResponse = await trpcGet(app, alice.token, "trip.get", {
			tripId: created.id,
		});
		expect(detailResponse.status).toBe(200);
		const detail = await readSuccess<TripDetail>(detailResponse);
		expect(detail.members.map((member) => member.displayName)).toEqual([
			"Alice",
		]);
		expect(detail.viewerMemberId).toBe(created.viewerMemberId);
	});

	test("sets no-store on domain responses", async () => {
		const app = createTestApp();
		const session = await createSession(app);
		const response = await trpcGet(app, session.token, "trip.list");
		expect(response.headers.get("Cache-Control")).toBe("no-store");
	});

	test("rejects a cookie mutation without an allowed origin", async () => {
		const app = createTestApp();
		const exchange = await app.request(
			"/auth/exchange",
			exchangeRequest(await signSupabaseToken(), { transport: "cookie" }).init,
			env,
		);
		expect(exchange.status).toBe(200);
		const cookie = requireSessionIdCookie(exchange);

		const response = await app.request(
			"/trpc/trip.create",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Cookie: `__Host-fairshare_session=${cookie}`,
				},
				body: JSON.stringify({
					name: "Blocked trip",
					currency: "EUR",
					hostName: "Ana",
				}),
			},
			env,
		);
		expect(response.status).toBe(403);
		expect((await readError(response)).error.code).toBe("origin_not_allowed");
	});

	test("retries a join-code collision without leaving a partial trip", async () => {
		const db = makeDb();
		await db.insert(trips).values({
			id: "existing_trip",
			name: "Existing",
			currency: "EUR",
			joinCode: "AAAAAA",
			createdAt: fixedNow,
		});

		const codes = ["AAAAAA", "BBBBBB"];
		await createGuestPrincipal(db, {
			id: "principal_retry",
			now: fixedNow,
		});
		const services = createAppServices({
			db,
			now: () => fixedNow,
			createId: (() => {
				let index = 0;
				return () => {
					index += 1;
					return `generated_${index}`;
				};
			})(),
			generateJoinCode: () => codes.shift() ?? "CCCCCC",
		});

		const detail = await services.trips.create(
			{ name: "New trip", currency: "EUR", hostName: "Ana" },
			{ id: "principal_retry", kind: "guest" },
		);

		const [trip] = await db.select().from(trips).where(eq(trips.id, detail.id));
		expect(trip?.joinCode).toBe("BBBBBB");
		const members = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.tripId, detail.id));
		expect(members).toHaveLength(1);
		expect(members[0]?.principalId).toBe("principal_retry");
	});
	test("joins a trip with a normalized code and creates one membership", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const bob = await createSession(app);
		const trip = await readSuccess<TripDetail>(
			await trpcPost(app, host.token, "trip.create", {
				name: "Join trip",
				currency: "EUR",
				hostName: "Host",
			}),
		);
		const codeResponse = await getJoinCode(app, host.token, trip.id);
		expect(codeResponse.status).toBe(200);
		const joinCode = await readSuccess<TripJoinCodeResponse>(codeResponse);
		expect(joinCode.code).toMatch(/^[A-Z2-9]{6}$/);
		expect(joinCode.expiresAt).not.toBeNull();

		const joined = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: ` ${joinCode.code.toLowerCase()} `, displayName: "  Bob  " },
			{ "CF-Connecting-IP": "203.0.113.31" },
		);
		expect(joined.status).toBe(200);
		const detail = await readSuccess<TripDetail>(joined);
		expect(detail.id).toBe(trip.id);
		expect(detail.members.map((member) => member.displayName)).toEqual([
			"Host",
			"Bob",
		]);
		expect(detail.viewerMemberId).not.toBe(trip.viewerMemberId);

		const db = makeDb();
		const [bobMember] = await db
			.select()
			.from(tripMembers)
			.where(
				and(
					eq(tripMembers.tripId, trip.id),
					eq(tripMembers.principalId, bob.principalId),
				),
			);
		expect(bobMember?.isHost).toBe(false);
		expect(bobMember?.removedAt).toBeNull();

		// Joining again is idempotent.
		const again = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: joinCode.code, displayName: "Another name" },
			{ "CF-Connecting-IP": "203.0.113.31" },
		);
		expect((await readSuccess<TripDetail>(again)).members).toHaveLength(2);
	});

	test("exposes the join code only to the host", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const bob = await createSession(app);
		const outsider = await createSession(app);
		const trip = await readSuccess<TripDetail>(
			await trpcPost(app, host.token, "trip.create", {
				name: "Private code",
				currency: "EUR",
				hostName: "Host",
			}),
		);
		const joinCode = await readSuccess<TripJoinCodeResponse>(
			await getJoinCode(app, host.token, trip.id),
		);
		await readSuccess<TripDetail>(
			await trpcPost(
				app,
				bob.token,
				"trip.join",
				{ code: joinCode.code, displayName: "Bob" },
				{ "CF-Connecting-IP": "203.0.113.32" },
			),
		);

		expect((await getJoinCode(app, bob.token, trip.id)).status).toBe(403);
		expect((await getJoinCode(app, outsider.token, trip.id)).status).toBe(404);
		expect(JSON.stringify(trip)).not.toContain("joinCode");
	});

	test("rotates the code and invalidates the old one", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const bob = await createSession(app);
		const trip = await readSuccess<TripDetail>(
			await trpcPost(app, host.token, "trip.create", {
				name: "Rotate trip",
				currency: "EUR",
				hostName: "Host",
			}),
		);
		const oldCode = await readSuccess<TripJoinCodeResponse>(
			await getJoinCode(app, host.token, trip.id),
		);

		const rotatedResponse = await trpcPost(
			app,
			host.token,
			"trip.rotateJoinCode",
			{ tripId: trip.id },
		);
		expect(rotatedResponse.status).toBe(200);
		const rotated = await readSuccess<TripJoinCodeResponse>(rotatedResponse);
		expect(rotated.code).not.toBe(oldCode.code);
		expect(rotated.expiresAt).not.toBeNull();

		const oldAttempt = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: oldCode.code, displayName: "Bob" },
			{ "CF-Connecting-IP": "203.0.113.33" },
		);
		expect(oldAttempt.status).toBe(404);
		const newAttempt = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: rotated.code, displayName: "Bob" },
			{ "CF-Connecting-IP": "203.0.113.33" },
		);
		expect(newAttempt.status).toBe(200);
		expect(
			(
				await trpcPost(app, bob.token, "trip.rotateJoinCode", {
					tripId: trip.id,
				})
			).status,
		).toBe(403);
	});

	test("reactivates a soft-removed membership", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const bob = await createSession(app);
		const trip = await readSuccess<TripDetail>(
			await trpcPost(app, host.token, "trip.create", {
				name: "Rejoin trip",
				currency: "EUR",
				hostName: "Host",
			}),
		);
		const joinCode = await readSuccess<TripJoinCodeResponse>(
			await getJoinCode(app, host.token, trip.id),
		);
		const first = await readSuccess<TripDetail>(
			await trpcPost(
				app,
				bob.token,
				"trip.join",
				{ code: joinCode.code, displayName: "Bob" },
				{ "CF-Connecting-IP": "203.0.113.34" },
			),
		);
		const bobMemberId = first.viewerMemberId;

		const db = makeDb();
		await db
			.update(tripMembers)
			.set({ removedAt: fixedNow })
			.where(eq(tripMembers.id, bobMemberId));
		expect(
			(await trpcGet(app, bob.token, "trip.get", { tripId: trip.id })).status,
		).toBe(404);

		const rejoined = await readSuccess<TripDetail>(
			await trpcPost(
				app,
				bob.token,
				"trip.join",
				{ code: joinCode.code, displayName: "Bobby" },
				{ "CF-Connecting-IP": "203.0.113.34" },
			),
		);
		expect(rejoined.viewerMemberId).toBe(bobMemberId);
		expect(
			rejoined.members.find((member) => member.memberId === bobMemberId)
				?.displayName,
		).toBe("Bobby");
		const [reactivated] = await db
			.select()
			.from(tripMembers)
			.where(eq(tripMembers.id, bobMemberId));
		expect(reactivated?.removedAt).toBeNull();
	});

	test("returns the same invalid-code response for missing and expired codes", async () => {
		const app = createTestApp();
		const host = await createSession(app);
		const bob = await createSession(app);
		const trip = await readSuccess<TripDetail>(
			await trpcPost(app, host.token, "trip.create", {
				name: "Expired trip",
				currency: "EUR",
				hostName: "Host",
			}),
		);
		const joinCode = await readSuccess<TripJoinCodeResponse>(
			await getJoinCode(app, host.token, trip.id),
		);

		const db = makeDb();
		await db
			.update(trips)
			.set({ joinCodeExpiresAt: new Date(fixedNow.getTime() - 1) })
			.where(eq(trips.id, trip.id));

		const expired = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: joinCode.code, displayName: "Bob" },
			{ "CF-Connecting-IP": "203.0.113.35" },
		);
		const missing = await trpcPost(
			app,
			bob.token,
			"trip.join",
			{ code: "ZZZZZZ", displayName: "Bob" },
			{ "CF-Connecting-IP": "203.0.113.35" },
		);
		expect(expired.status).toBe(404);
		expect(missing.status).toBe(404);
		const expiredBody = await readTrpcError(expired);
		const missingBody = await readTrpcError(missing);
		expect(expiredBody.error.data.apiError).toEqual(
			missingBody.error.data.apiError,
		);
		expect(expiredBody.error.data.apiError?.message).toBe(
			"That join code is not valid or has expired",
		);
	});

	test("rate-limits per client IP and reports retry metadata", async () => {
		const db = makeDb();
		const services = createAppServices({
			db,
			now: () => fixedNow,
			joinAttempt: {
				identifier: "198.51.100.77",
				ipRateLimit: { limit: 2, windowMs: 60_000 },
				codeRateLimit: { limit: 100, windowMs: 60_000 },
			},
		});
		const caller = { id: "principal_join_limit", kind: "guest" } as const;

		const first = await services.trips.join(
			{ code: "ABCD23", displayName: "Bo" },
			caller,
		);
		const second = await services.trips.join(
			{ code: "ABCD23", displayName: "Bo" },
			caller,
		);
		const third = await services.trips.join(
			{ code: "ABCD23", displayName: "Bo" },
			caller,
		);
		expect(first).toEqual({ ok: false, reason: "invalid_code" });
		expect(second).toEqual({ ok: false, reason: "invalid_code" });
		expect(third).toMatchObject({ ok: false, reason: "rate_limited" });
		if (third.ok || third.reason !== "rate_limited") {
			throw new Error("Expected a rate-limited join result");
		}
		expect(third.retryAfterSeconds).toBeGreaterThan(0);
	});
	test("returns 429 with retry metadata after too many attempts from one IP", async () => {
		const app = createTestApp();
		const session = await createSession(app);
		const headers = { "CF-Connecting-IP": "203.0.113.40" };

		let lastStatus = 0;
		let lastBody: TrpcErrorResponse | null = null;
		for (let attempt = 0; attempt < 21; attempt += 1) {
			const response = await trpcPost(
				app,
				session.token,
				"trip.join",
				{ code: "ZZZZZZ", displayName: "Bo" },
				headers,
			);
			lastStatus = response.status;
			if (lastStatus !== 404) {
				lastBody = await readTrpcError(response);
				break;
			}
		}

		expect(lastStatus).toBe(429);
		expect(lastBody?.error.data.apiError?.code).toBe("rate_limited");
		expect(lastBody?.error.data.apiError?.retryAfterSeconds).toBeGreaterThan(0);
	});
});
