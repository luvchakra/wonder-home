import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: null as null | string, rpc: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@wonderhome/core/db/admin", () => ({ createAdminClient: () => ({ rpc: state.rpc }) }));
vi.mock("../../_lib/platform-staff", async () => {
  const { platformCan } = await vi.importActual<typeof import("@wonderhome/core/platform/admin")>("@wonderhome/core/platform/admin");
  return {
    platformStaff: async (capability: never) => {
      const staff = state.role ? ({ profileId: "profile-1", role: state.role } as never) : null;
      return staff && platformCan(staff, capability) ? staff : null;
    },
  };
});

const { setFeedbackOpenAction, setFeedbackTicketsAction } = await import("./actions");

beforeEach(() => {
  state.role = null;
  state.rpc = vi.fn(async () => ({ error: null }));
});

describe("the Send feedback switch in Platform admin", () => {
  it("is refused to anyone who is not staff, and to support staff", async () => {
    expect(await setFeedbackOpenAction(false)).toMatchObject({ tone: "risk" });
    state.role = "support";
    expect(await setFeedbackOpenAction(false)).toMatchObject({ tone: "risk" });
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("keeps the ticket switch to owners and operators too", async () => {
    state.role = "support";
    expect(await setFeedbackTicketsAction(true)).toMatchObject({ tone: "risk" });
    expect(state.rpc).not.toHaveBeenCalled();
    state.role = "operator";
    expect(await setFeedbackTicketsAction(true)).toMatchObject({ tone: "info" });
    expect(state.rpc).toHaveBeenCalledWith("platform_setting_set", { p_key: "feedback.tickets", p_value: "on", p_actor: "profile-1" });
  });

  it("is saved for an owner through the audited function", async () => {
    state.role = "owner";
    expect(await setFeedbackOpenAction(false)).toMatchObject({ tone: "info" });
    expect(state.rpc).toHaveBeenCalledWith("platform_setting_set", { p_key: "feedback.enabled", p_value: "off", p_actor: "profile-1" });
  });
});
