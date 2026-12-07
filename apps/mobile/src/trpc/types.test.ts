import { expect, test } from "bun:test";
import type { AppRouter } from "@fairshare/trpc";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";

type Inputs = inferRouterInputs<AppRouter>;
type Outputs = inferRouterOutputs<AppRouter>;

const getInput: Inputs["trip"]["get"] = { tripId: "trip_1" };
const detail: Outputs["trip"]["get"] = {
	id: "trip_1",
	name: "Lisbon trip",
	currency: "EUR",
	createdAt: "2026-12-05T10:00:00.000Z",
	viewerMemberId: "member_1",
	claimModerationMode: "host_only",
	members: [
		{
			memberId: "member_1",
			displayName: "Ana",
			isHost: true,
			isPlaceholder: false,
		},
	],
};

// @ts-expect-error tripId is a string
const badInput: Inputs["trip"]["get"] = { tripId: 123 };
// @ts-expect-error joinCode is not part of the client contract
const leakedDetail: Outputs["trip"]["get"] = { ...detail, joinCode: "ABC234" };
test("client inference crosses the package boundary", () => {
	expect(getInput.tripId).toBe("trip_1");
	expect(detail.members[0]?.isHost).toBe(true);
	expect(badInput).toBeDefined();
	expect(leakedDetail).toBeDefined();
});
