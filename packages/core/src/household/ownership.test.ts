import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../db/admin", () => ({ createAdminClient: () => ({ rpc }) }));

import { adminGrant } from "../db/admin-context";
import type { HouseholdMembership } from "../identity/schemas";
import { ownerCandidates, transferOwnership } from "./ownership";

const owner = { memberId: "m-1", memberType: "adult", roles: ["head"], household: { id: "h-1", ownerMemberId: "m-1" } } as unknown as HouseholdMembership;
const input = { householdId: "h-1", actorProfileId: "p-1", newOwnerMemberId: "m-2" };

beforeEach(() => rpc.mockReset());

describe("transferOwnership", () => {
  it("can't be started for anyone but the owner", () => {
    expect(() => adminGrant.householdOwner({ ...owner, memberId: "m-9" }, "hand over ownership")).toThrow();
  });

  it("turns each answer from the database into one the screen has words for", async () => {
    const grant = adminGrant.householdOwner(owner, "hand over ownership");
    const answers = [
      [null, "ok"],
      [{ code: "PGRST202", message: "no function" }, "not_available"],
      [{ code: "42501", message: "not_owner" }, "not_owner"],
      [{ code: "22023", message: "not_eligible" }, "not_eligible"],
      [{ code: "57014", message: "timeout" }, "failed"],
    ] as const;
    for (const [error, expected] of answers) {
      rpc.mockResolvedValueOnce({ error });
      expect(await transferOwnership(grant, input)).toBe(expected);
    }
    expect(rpc).toHaveBeenCalledWith("transfer_household_ownership", { p_household_id: "h-1", p_actor_profile_id: "p-1", p_new_owner_member_id: "m-2" });
  });
});

describe("ownerCandidates", () => {
  it("leaves out somebody whose own data is about to be deleted, and uses the name people go by", async () => {
    const answers: Record<string, unknown> = {
      household_members: [
        { id: "m-2", display_name: "Arun Sharma", nickname: "Aru", nickname_preferred: true },
        { id: "m-3", display_name: "Meera", nickname: null, nickname_preferred: false },
      ],
      privacy_requests: [{ subject_member_id: "m-3" }],
    };
    const client = {
      from: (table: string) => {
        const query: Record<string, unknown> = {};
        for (const step of ["select", "eq", "not", "neq", "in", "order"]) query[step] = () => query;
        query.limit = async () => ({ data: answers[table], error: null });
        return query;
      },
    };
    expect(await ownerCandidates(client as never, "h-1", "m-1")).toEqual([{ memberId: "m-2", name: "Aru" }]);
  });
});
