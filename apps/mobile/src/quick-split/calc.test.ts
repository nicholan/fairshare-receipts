import { describe, expect, test } from "bun:test";
import { toCents } from "@fairshare/shared";

import { computeQuickSplit } from "./calc";

const alex = { id: "member_a", name: "Alex" };
const bo = { id: "member_b", name: "Bo" };

describe("computeQuickSplit", () => {
	test("splits claimed items evenly and allocates extras proportionally", () => {
		const result = computeQuickSplit({
			members: [alex, bo],
			items: [
				{
					id: "item_1",
					description: "Pizza",
					totalCents: toCents(1000),
					claimantIds: [alex.id, bo.id],
				},
				{
					id: "item_2",
					description: "Wine",
					totalCents: toCents(500),
					claimantIds: [alex.id],
				},
			],
			taxCents: toCents(150),
		});

		expect(result.participants).toEqual([
			{
				participantId: alex.id,
				itemsCents: toCents(1000),
				extrasCents: toCents(100),
				totalCents: toCents(1100),
			},
			{
				participantId: bo.id,
				itemsCents: toCents(500),
				extrasCents: toCents(50),
				totalCents: toCents(550),
			},
		]);
		expect(result.totalCents).toBe(toCents(1650));
		expect(result.reconciles).toBe(true);
	});

	test("tracks unclaimed items and their extras instead of redistributing", () => {
		const result = computeQuickSplit({
			members: [alex, bo],
			items: [
				{
					id: "item_1",
					description: "Dinner",
					totalCents: toCents(900),
					claimantIds: [alex.id],
				},
				{
					id: "item_2",
					description: "Dessert nobody picked",
					totalCents: toCents(300),
					claimantIds: [],
				},
			],
			taxCents: toCents(120),
		});

		expect(result.unclaimedItemsCents).toBe(toCents(300));
		expect(result.unclaimedExtrasCents).toBe(toCents(30));
		expect(result.participants[0]?.totalCents).toBe(toCents(990));
		expect(result.participants[1]?.totalCents).toBe(toCents(0));
		expect(
			result.participants.reduce(
				(sum, share) => sum + share.totalCents,
				result.unclaimedItemsCents + result.unclaimedExtrasCents,
			),
		).toBe(result.totalCents);
		expect(result.reconciles).toBe(true);
	});

	test("keeps three-way splits and tip rounding exact", () => {
		const result = computeQuickSplit({
			members: [alex, bo, { id: "member_c", name: "Cy" }],
			items: [
				{
					id: "item_1",
					description: "Shared plate",
					totalCents: toCents(1000),
					claimantIds: [alex.id, bo.id, "member_c"],
				},
			],
			tipCents: toCents(100),
		});

		expect(result.participants.map((share) => share.totalCents)).toEqual([
			toCents(368),
			toCents(366),
			toCents(366),
		]);
		expect(result.totalCents).toBe(toCents(1100));
		expect(result.reconciles).toBe(true);
	});

	test("rejects an empty member list", () => {
		expect(() => computeQuickSplit({ members: [], items: [] })).toThrow(
			"Add at least one person",
		);
	});
});
