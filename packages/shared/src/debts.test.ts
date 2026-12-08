import { describe, expect, test } from "bun:test";

import {
	applySettlements,
	buildBalances,
	type ContributionInput,
	simplifyAcrossTrips,
	simplifyDebts,
	toPrincipalContributions,
} from "./debts";
import { type Cents, toCents } from "./money";
import { plain } from "./test-helpers";

describe("buildBalances", () => {
	test("computes nets from paid and owed amounts", () => {
		const balances = buildBalances([
			{
				participantId: "ana",
				paidCents: toCents(1000),
				owedCents: toCents(500),
			},
			{ participantId: "bo", paidCents: toCents(0), owedCents: toCents(500) },
		]);

		expect(balances.map((balance) => balance.netCents)).toEqual([500, -500]);
	});

	test("rejects duplicate participants", () => {
		expect(() =>
			buildBalances([
				{ participantId: "ana", paidCents: toCents(1), owedCents: toCents(1) },
				{ participantId: "ana", paidCents: toCents(1), owedCents: toCents(1) },
			]),
		).toThrow(RangeError);
	});
});

describe("applySettlements", () => {
	const balances = buildBalances([
		{
			participantId: "ana",
			paidCents: toCents(1000),
			owedCents: toCents(500),
		},
		{ participantId: "bo", paidCents: toCents(0), owedCents: toCents(500) },
	]);

	test("moves a payer's net toward zero and preserves receipt attribution", () => {
		const netted = applySettlements(balances, [
			{
				fromParticipantId: "bo",
				toParticipantId: "ana",
				amountCents: toCents(500),
			},
		]);

		expect(plain(netted)).toEqual([
			{
				participantId: "ana",
				paidCents: 1000,
				owedCents: 500,
				netCents: 0,
			},
			{ participantId: "bo", paidCents: 0, owedCents: 500, netCents: 0 },
		]);
	});

	test("supports partial payments and conserves the total net", () => {
		const netted = applySettlements(balances, [
			{
				fromParticipantId: "bo",
				toParticipantId: "ana",
				amountCents: toCents(200),
			},
		]);

		expect(netted.map((balance) => balance.netCents)).toEqual([300, -300]);
		expect(netted.reduce((total, balance) => total + balance.netCents, 0)).toBe(
			0,
		);
		expect(simplifyDebts(netted).unallocatedCents).toBe(0);
	});

	test("allows a payment to flip a position into a credit", () => {
		const netted = applySettlements(balances, [
			{
				fromParticipantId: "bo",
				toParticipantId: "ana",
				amountCents: toCents(600),
			},
		]);

		expect(netted.map((balance) => balance.netCents)).toEqual([-100, 100]);
	});

	test("rejects self-settlements, unknown participants, and bad amounts", () => {
		expect(() =>
			applySettlements(balances, [
				{
					fromParticipantId: "ana",
					toParticipantId: "ana",
					amountCents: toCents(1),
				},
			]),
		).toThrow(RangeError);
		expect(() =>
			applySettlements(balances, [
				{
					fromParticipantId: "zoe",
					toParticipantId: "ana",
					amountCents: toCents(1),
				},
			]),
		).toThrow(RangeError);
		expect(() =>
			applySettlements(balances, [
				{
					fromParticipantId: "bo",
					toParticipantId: "ana",
					amountCents: toCents(0),
				},
			]),
		).toThrow(RangeError);
		expect(() =>
			applySettlements(balances, [
				{
					fromParticipantId: "bo",
					toParticipantId: "ana",
					amountCents: toCents(-1),
				},
			]),
		).toThrow(RangeError);
		expect(() =>
			applySettlements(balances, [
				{
					fromParticipantId: "bo",
					toParticipantId: "ana",
					amountCents: toCents(1.5),
				},
			]),
		).toThrow(RangeError);
	});
});

describe("simplifyDebts", () => {
	test("settles a simple two-person debt", () => {
		const summary = simplifyDebts(
			buildBalances([
				{
					participantId: "ana",
					paidCents: toCents(1000),
					owedCents: toCents(500),
				},
				{ participantId: "bo", paidCents: toCents(0), owedCents: toCents(500) },
			]),
		);

		expect(plain(summary.transfers)).toEqual([
			{
				fromParticipantId: "bo",
				toParticipantId: "ana",
				amountCents: 500,
			},
		]);
		expect(summary.unallocatedCents).toBe(0);
	});

	test("produces at most n-1 transfers and is deterministic", () => {
		const summary = simplifyDebts(
			buildBalances([
				{
					participantId: "ana",
					paidCents: toCents(500),
					owedCents: toCents(0),
				},
				{ participantId: "bo", paidCents: toCents(500), owedCents: toCents(0) },
				{ participantId: "cy", paidCents: toCents(0), owedCents: toCents(400) },
				{ participantId: "di", paidCents: toCents(0), owedCents: toCents(600) },
			]),
		);

		expect(plain(summary.transfers)).toEqual([
			{ fromParticipantId: "di", toParticipantId: "ana", amountCents: 500 },
			{ fromParticipantId: "di", toParticipantId: "bo", amountCents: 100 },
			{ fromParticipantId: "cy", toParticipantId: "bo", amountCents: 400 },
		]);
		expect(summary.unallocatedCents).toBe(0);
	});

	test("breaks equal-amount ties by codepoint order, not locale order", () => {
		const summary = simplifyDebts(
			buildBalances([
				{ participantId: "a", paidCents: toCents(100), owedCents: toCents(0) },
				{ participantId: "A", paidCents: toCents(100), owedCents: toCents(0) },
				{ participantId: "_", paidCents: toCents(100), owedCents: toCents(0) },
				{ participantId: "z", paidCents: toCents(0), owedCents: toCents(300) },
			]),
		);

		// Codepoint order is "A" < "_" < "a"; locale collation would put "_" first.
		expect(plain(summary.transfers)).toEqual([
			{ fromParticipantId: "z", toParticipantId: "A", amountCents: 100 },
			{ fromParticipantId: "z", toParticipantId: "_", amountCents: 100 },
			{ fromParticipantId: "z", toParticipantId: "a", amountCents: 100 },
		]);
		expect(summary.unallocatedCents).toBe(0);
	});

	test("returns nothing when everyone is square", () => {
		const summary = simplifyDebts(
			buildBalances([
				{
					participantId: "ana",
					paidCents: toCents(300),
					owedCents: toCents(300),
				},
			]),
		);

		expect(summary.transfers).toEqual([]);
		expect(summary.unallocatedCents).toBe(0);
	});

	test("reports money that nobody can settle yet", () => {
		const summary = simplifyDebts(
			buildBalances([
				{
					participantId: "ana",
					paidCents: toCents(1000),
					owedCents: toCents(500),
				},
			]),
		);

		expect(summary.transfers).toEqual([]);
		expect(summary.unallocatedCents).toBe(500);
	});
});

describe("simplifyAcrossTrips", () => {
	test("nets balances across trips before settling", () => {
		const tripA: ContributionInput[] = [
			{
				participantId: "ana",
				paidCents: toCents(2000),
				owedCents: toCents(1000),
			},
			{ participantId: "bo", paidCents: toCents(0), owedCents: toCents(1000) },
		];
		const tripB: ContributionInput[] = [
			{ participantId: "ana", paidCents: toCents(0), owedCents: toCents(700) },
			{ participantId: "bo", paidCents: toCents(700), owedCents: toCents(0) },
		];

		const summary = simplifyAcrossTrips([tripA, tripB]);

		expect(plain(summary.transfers)).toEqual([
			{ fromParticipantId: "bo", toParticipantId: "ana", amountCents: 300 },
		]);
		expect(summary.unallocatedCents).toBe(0);
	});
});

describe("toPrincipalContributions", () => {
	test("aggregates one principal's different member ids across trips", () => {
		const contributions = toPrincipalContributions(
			[
				{ memberId: "member_ana_trip_a", principalId: "prn_ana" },
				{ memberId: "member_bo_trip_a", principalId: "prn_bo" },
				{ memberId: "member_ana_trip_b", principalId: "prn_ana" },
				{ memberId: "member_bo_trip_b", principalId: "prn_bo" },
			],
			[
				{
					memberId: "member_ana_trip_a",
					paidCents: toCents(2000),
					owedCents: toCents(1000),
				},
				{
					memberId: "member_bo_trip_a",
					paidCents: toCents(0),
					owedCents: toCents(1000),
				},
				{
					memberId: "member_ana_trip_b",
					paidCents: toCents(0),
					owedCents: toCents(700),
				},
				{
					memberId: "member_bo_trip_b",
					paidCents: toCents(700),
					owedCents: toCents(0),
				},
			],
		);

		expect(plain(contributions)).toEqual([
			{ participantId: "prn_ana", paidCents: 2000, owedCents: 1700 },
			{ participantId: "prn_bo", paidCents: 700, owedCents: 1000 },
		]);

		const summary = simplifyDebts(buildBalances(contributions));
		expect(plain(summary.transfers)).toEqual([
			{
				fromParticipantId: "prn_bo",
				toParticipantId: "prn_ana",
				amountCents: 300,
			},
		]);
		expect(summary.unallocatedCents).toBe(0);
	});

	test("sums duplicate contributions for the same member", () => {
		const contributions = toPrincipalContributions(
			[{ memberId: "member_ana", principalId: "prn_ana" }],
			[
				{
					memberId: "member_ana",
					paidCents: toCents(300),
					owedCents: toCents(100),
				},
				{
					memberId: "member_ana",
					paidCents: toCents(200),
					owedCents: toCents(400),
				},
			],
		);

		expect(plain(contributions)).toEqual([
			{ participantId: "prn_ana", paidCents: 500, owedCents: 500 },
		]);
	});

	test("rejects a contribution for an unknown member", () => {
		expect(() =>
			toPrincipalContributions(
				[{ memberId: "member_ana", principalId: "prn_ana" }],
				[
					{
						memberId: "member_unknown",
						paidCents: toCents(100),
						owedCents: toCents(0),
					},
				],
			),
		).toThrow(RangeError);
	});

	test("rejects duplicate member links", () => {
		expect(() =>
			toPrincipalContributions(
				[
					{ memberId: "member_ana", principalId: "prn_ana" },
					{ memberId: "member_ana", principalId: "prn_ana" },
				],
				[],
			),
		).toThrow(RangeError);
	});

	test("includes a linked principal with no contributions", () => {
		const contributions = toPrincipalContributions(
			[
				{ memberId: "member_ana", principalId: "prn_ana" },
				{ memberId: "member_bo", principalId: "prn_bo" },
			],
			[
				{
					memberId: "member_ana",
					paidCents: toCents(100),
					owedCents: toCents(100),
				},
			],
		);

		expect(plain(contributions)).toEqual([
			{ participantId: "prn_ana", paidCents: 100, owedCents: 100 },
			{ participantId: "prn_bo", paidCents: 0, owedCents: 0 },
		]);
	});

	test("rejects negative contributions", () => {
		expect(() =>
			toPrincipalContributions(
				[{ memberId: "member_ana", principalId: "prn_ana" }],
				[
					{
						memberId: "member_ana",
						paidCents: toCents(-1),
						owedCents: toCents(0),
					},
				],
			),
		).toThrow(RangeError);

		expect(() =>
			toPrincipalContributions(
				[{ memberId: "member_ana", principalId: "prn_ana" }],
				[
					{
						memberId: "member_ana",
						paidCents: toCents(0),
						owedCents: toCents(-1),
					},
				],
			),
		).toThrow(RangeError);
	});

	test("rejects a non-integer contribution", () => {
		expect(() =>
			toPrincipalContributions(
				[{ memberId: "member_ana", principalId: "prn_ana" }],
				[
					{
						memberId: "member_ana",
						// Runtime guard test: the brand is erased at runtime.
						paidCents: 1.5 as Cents,
						owedCents: toCents(0),
					},
				],
			),
		).toThrow(RangeError);
	});
});
