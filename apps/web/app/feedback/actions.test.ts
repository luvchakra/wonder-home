import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ open: true, tickets: false, after: vi.fn(), send: vi.fn(), edit: vi.fn(), remove: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@wonderhome/core/db/server", () => ({ createClient: async () => ({}), getVerifiedUser: async () => ({ id: "profile-1" }) }));
vi.mock("@wonderhome/core/identity/households", () => ({ requireMembership: async () => ({}) }));
vi.mock("@wonderhome/core/platform/settings", () => ({ feedbackOpen: async () => state.open, feedbackTicketsOn: async () => state.tickets }));
vi.mock("next/server", () => ({ after: state.after }));
vi.mock("@wonderhome/core/db/admin-context", () => ({ adminClientFor: () => ({}), adminGrant: { worker: () => ({}) } }));
vi.mock("@wonderhome/core/feedback/tickets", () => ({ handOverTickets: vi.fn() }));
vi.mock("@wonderhome/core/feedback/repository", () => ({ sendFeedback: state.send, editFeedback: state.edit, removeFeedback: state.remove }));

const { editFeedbackAction, removeFeedbackAction, sendFeedbackAction } = await import("./actions");

const ID = "7b0c1c1e-3f43-4d0c-9a53-0c1c6a3f1f11";
const words = { kind: "idea", area: "app", message: "A darker night mode" };

beforeEach(() => {
  state.open = true;
  state.tickets = false;
  state.after.mockReset();
  state.send.mockReset().mockResolvedValue({ ok: true });
  state.edit.mockReset().mockResolvedValue(true);
  state.remove.mockReset().mockResolvedValue(undefined);
});

describe("Send feedback and its switch", () => {
  it("takes feedback while it is on", async () => {
    expect(await sendFeedbackAction(ID, words)).toEqual({ ok: true });
    expect(state.send).toHaveBeenCalledOnce();
  });

  it("hands over a customer ticket only after a saved message, and only while that is on", async () => {
    await sendFeedbackAction(ID, words);
    expect(state.after).not.toHaveBeenCalled();
    state.tickets = true;
    state.send.mockResolvedValue({ ok: false, reason: "limit" });
    await sendFeedbackAction(ID, words);
    expect(state.after).not.toHaveBeenCalled();
    state.send.mockResolvedValue({ ok: true });
    expect(await sendFeedbackAction(ID, words)).toEqual({ ok: true });
    expect(state.after).toHaveBeenCalledOnce();
  });

  it("refuses new and reworded feedback on the server while it is off, and still removes", async () => {
    state.open = false;
    expect(await sendFeedbackAction(ID, words)).toEqual({ ok: false, reason: "closed" });
    expect(await editFeedbackAction(ID, words)).toEqual({ ok: false, reason: "closed" });
    expect(state.send).not.toHaveBeenCalled();
    expect(state.edit).not.toHaveBeenCalled();
    expect(await removeFeedbackAction(ID)).toEqual({ ok: true });
  });
});
