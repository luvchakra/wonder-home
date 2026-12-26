import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setErrorReporter, type ErrorReport } from "@wonderhome/core/observability/error-reporter";
import { hi } from "@wonderhome/core/i18n/messages/hi";

const auth = vi.hoisted(() => ({ signInWithPassword: vi.fn(), resend: vi.fn() }));
const language = vi.hoisted(() => ({ value: "en" }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => undefined }),
  headers: async () => new Headers({ host: "home.world.test", "x-forwarded-proto": "https", "accept-language": language.value }),
}));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
vi.mock("@wonderhome/core/db/server", () => ({ createClient: async () => ({ auth }), verifyUser: async () => null }));
vi.mock("@wonderhome/core/identity/households", () => ({
  createHousehold: async () => {
    throw new Error("createHousehold failed: 57014");
  },
  requireHouseholdAdmin: async () => {
    throw new Error("requireHouseholdAdmin failed: 57014");
  },
}));

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};
const reported: ErrorReport[] = [];

beforeEach(() => {
  language.value = "en";
  reported.length = 0;
  setErrorReporter((report) => reported.push(report));
  auth.signInWithPassword.mockReset();
  auth.resend.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => setErrorReporter(null));

describe("what the sign-in screens answer", () => {
  const credentials = () => form({ email: "asha@family.test", password: "correct-horse" });

  it("sends a new link to somebody who hasn't confirmed their address, instead of blaming the password", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { code: "email_not_confirmed" } });
    const { signIn } = await import("./actions");
    expect((await signIn({}, credentials())).notice).toContain("asha@family.test");
    expect(auth.resend).toHaveBeenCalledOnce();
    auth.resend.mockResolvedValue({ error: { code: "over_email_send_rate_limit" } });
    expect((await signIn({}, credentials())).error).toMatch(/^Confirm your email address first/);
  });

  it("answers a wrong password in the reader's language, and sends nothing", async () => {
    language.value = "hi";
    auth.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { code: "invalid_credentials" } });
    const { signIn } = await import("./actions");
    expect(await signIn({}, credentials())).toEqual({ error: hi["account.msg.signInFailed"] });
    expect(auth.resend).not.toHaveBeenCalled();
  });
});

describe("a failure that stops somebody is reported, so it alerts (HOME-78)", () => {
  it("creating a household", async () => {
    const { createHouseholdAction } = await import("./actions");
    const answer = await createHouseholdAction({}, form({ householdName: "Rao Home", displayName: "Asha", timezone: "Asia/Kolkata" }));
    expect(answer.error).toBe("We could not create the household. Please try again.");
    expect(reported).toHaveLength(1);
  });

  it("inviting somebody", async () => {
    const { inviteMemberAction } = await import("./household-actions");
    const answer = await inviteMemberAction({}, form({ householdId: "0b9f3c0e-6f1e-4c39-9a53-0a4c3f1f2a11", email: "b@family.test", displayName: "Bina" }));
    expect(answer.error).toBe("We could not create that invitation. Please try again.");
    expect(reported).toHaveLength(1);
  });
});
