import { env } from "cloudflare:test";
import type {
	QuickSplitDetail,
	QuickSplitListResponse,
	QuickSplitSummary,
} from "@fairshare/shared";
import { describe, expect, test } from "vitest";

import {
	createTestApp,
	exchangeRequest,
	readExchange,
	requireToken,
	signSupabaseToken,
} from "./auth-helpers";
import { createSession, readSuccess, trpcGet, trpcPost } from "./trpc-helpers";

function saveInput(title?: string) {
	return {
		...(title === undefined ? {} : { title }),
		merchant: "Cafe",
		purchasedAt: "2026-12-07",
		members: [
			{ id: "member_a", name: "Alex" },
			{ id: "member_b", name: "Bo" },
		],
		items: [
			{
				id: "item_1",
				description: "Pizza",
				totalCents: 1200,
				claimantIds: ["member_a", "member_b"],
			},
		],
		taxCents: 100,
		tipCents: 0,
	};
}

async function save(
	app: ReturnType<typeof createTestApp>,
	token: string,
	input: unknown,
): Promise<QuickSplitSummary> {
	return readSuccess<QuickSplitSummary>(
		await trpcPost(app, token, "quickSplit.save", input),
	);
}

describe("quickSplit", () => {
	test("saves a recomputed snapshot and lists it for the owner only", async () => {
		const app = createTestApp();
		const owner = await createSession(app);
		const other = await createSession(app);

		const saved = await save(app, owner.token, saveInput("  Dinner  "));
		expect(saved).toMatchObject({
			title: "Dinner",
			currency: "EUR",
			totalCents: 1300,
			participantCount: 2,
			itemCount: 1,
		});

		const history = await readSuccess<QuickSplitListResponse>(
			await trpcGet(app, owner.token, "quickSplit.list"),
		);
		expect(history.splits).toEqual([saved]);

		const detail = await readSuccess<QuickSplitDetail>(
			await trpcGet(app, owner.token, "quickSplit.get", {
				splitId: saved.id,
			}),
		);
		expect(detail).toMatchObject({
			title: "Dinner",
			merchant: "Cafe",
			purchasedAt: "2026-12-07",
			totalCents: 1300,
		});
		expect(detail.items[0]).toMatchObject({
			description: "Pizza",
			claimantIds: ["member_a", "member_b"],
		});
		expect(detail.members).toEqual([
			{
				id: "member_a",
				name: "Alex",
				itemsCents: 600,
				extrasCents: 50,
				totalCents: 650,
			},
			{
				id: "member_b",
				name: "Bo",
				itemsCents: 600,
				extrasCents: 50,
				totalCents: 650,
			},
		]);

		expect(
			(
				await trpcGet(app, other.token, "quickSplit.get", {
					splitId: saved.id,
				})
			).status,
		).toBe(404);

		const otherHistory = await readSuccess<QuickSplitListResponse>(
			await trpcGet(app, other.token, "quickSplit.list"),
		);
		expect(otherHistory.splits).toEqual([]);
	});

	test("defaults the title and keeps multiple saves", async () => {
		const app = createTestApp();
		const owner = await createSession(app);

		const first = await save(app, owner.token, saveInput());
		const second = await save(app, owner.token, saveInput("Second"));
		expect(first.title).toBe("Pizza");

		const history = await readSuccess<QuickSplitListResponse>(
			await trpcGet(app, owner.token, "quickSplit.list"),
		);
		expect(history.splits).toHaveLength(2);
		expect(history.splits).toEqual(expect.arrayContaining([first, second]));
	});

	test("rejects unknown claimants, duplicate ids, and a zero total", async () => {
		const app = createTestApp();
		const owner = await createSession(app);

		expect(
			(
				await trpcPost(app, owner.token, "quickSplit.save", {
					...saveInput(),
					items: [
						{
							...(saveInput().items[0] ?? {}),
							claimantIds: ["missing_member"],
						},
					],
				})
			).status,
		).toBe(400);

		expect(
			(
				await trpcPost(app, owner.token, "quickSplit.save", {
					...saveInput(),
					members: [
						{ id: "member_a", name: "Alex" },
						{ id: "member_a", name: "Alex again" },
					],
				})
			).status,
		).toBe(400);

		expect(
			(
				await trpcPost(app, owner.token, "quickSplit.save", {
					...saveInput(),
					items: [
						{
							id: "item_1",
							description: "Empty",
							totalCents: 0,
							claimantIds: [],
						},
					],
					taxCents: 0,
					tipCents: 0,
				})
			).status,
		).toBe(400);
	});
});

describe("quick split history merge", () => {
	test("moves guest saves to the account when an existing account merges", async () => {
		const app = createTestApp();
		const accountSubject = crypto.randomUUID();
		const guestSubject = crypto.randomUUID();

		const accountExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: accountSubject,
					isAnonymous: false,
					email: "quick-split@example.com",
					emailVerified: true,
				}),
			).init,
			env,
		);
		const accountToken = requireToken(await readExchange(accountExchange));

		const guestExchange = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: guestSubject,
					isAnonymous: true,
				}),
			).init,
			env,
		);
		const guestToken = requireToken(await readExchange(guestExchange));

		const saved = await save(app, guestToken, saveInput("Guest dinner"));

		const mergeResponse = await app.request(
			"/auth/exchange",
			exchangeRequest(
				await signSupabaseToken({
					sub: accountSubject,
					isAnonymous: false,
					email: "quick-split@example.com",
					emailVerified: true,
				}),
				{ sessionToken: guestToken },
			).init,
			env,
		);
		expect(mergeResponse.status).toBe(200);

		const history = await readSuccess<QuickSplitListResponse>(
			await trpcGet(app, accountToken, "quickSplit.list"),
		);
		expect(history.splits).toEqual([saved]);
	});
});
