import { describe, expect, test } from "bun:test";

import {
	canRecordSettlement,
	parseSettlementAmount,
	settlementAmountInput,
} from "./payment";

describe("settlementAmountInput", () => {
	test("prefills a parseable two-decimal amount", () => {
		expect(settlementAmountInput(0)).toBe("0.00");
		expect(settlementAmountInput(1250)).toBe("12.50");
		expect(settlementAmountInput(5)).toBe("0.05");
	});
});

describe("parseSettlementAmount", () => {
	test("parses decimals and comma separators", () => {
		expect(parseSettlementAmount({ text: "12.50", maxCents: 2000 })).toEqual({
			ok: true,
			amountCents: 1250,
		});
		expect(parseSettlementAmount({ text: "12,50", maxCents: 2000 })).toEqual({
			ok: true,
			amountCents: 1250,
		});
	});

	test("rejects empty, non-numeric, zero, and negative input", () => {
		expect(parseSettlementAmount({ text: "  ", maxCents: 2000 }).ok).toBe(
			false,
		);
		expect(parseSettlementAmount({ text: "abc", maxCents: 2000 }).ok).toBe(
			false,
		);
		expect(parseSettlementAmount({ text: "0", maxCents: 2000 }).ok).toBe(false);
		expect(parseSettlementAmount({ text: "-5", maxCents: 2000 }).ok).toBe(
			false,
		);
	});

	test("reports the local outstanding cap", () => {
		const result = parseSettlementAmount({ text: "20.01", maxCents: 2000 });
		expect(result).toEqual({
			ok: false,
			message: "The most outstanding here is €20.00.",
		});
	});
});

describe("canRecordSettlement", () => {
	test("allows the host and the payer only", () => {
		expect(
			canRecordSettlement({
				viewerMemberId: "member_2",
				isHost: true,
				fromMemberId: "member_1",
			}),
		).toBe(true);
		expect(
			canRecordSettlement({
				viewerMemberId: "member_2",
				isHost: false,
				fromMemberId: "member_2",
			}),
		).toBe(true);
		expect(
			canRecordSettlement({
				viewerMemberId: "member_2",
				isHost: false,
				fromMemberId: "member_1",
			}),
		).toBe(false);
		expect(
			canRecordSettlement({
				viewerMemberId: null,
				isHost: false,
				fromMemberId: "member_1",
			}),
		).toBe(false);
	});
});
