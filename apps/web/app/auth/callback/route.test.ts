import { beforeEach, describe, expect, it, vi } from "vitest";

const exchangeCodeForSession = vi.fn();
const verifyOtp = vi.fn();

vi.mock("@wonderhome/core/db/server", () => ({ createClient: async () => ({ auth: { exchangeCodeForSession, verifyOtp } }) }));
vi.mock("@wonderhome/core/identity/member-phone", () => ({ claimMembers: vi.fn() }));
const recordTermsAcceptance = vi.fn();
vi.mock("@wonderhome/core/legal/terms", async (original) => ({ ...(await original<object>()), recordTermsAcceptance }));
vi.mock("@wonderhome/core/db/admin-context", () => ({ adminClientFor: () => ({}), adminGrant: { signedRequest: () => ({}) } }));
vi.mock("@wonderhome/core/platform/admins-variable", () => ({ applyPlatformAdminsVariable: vi.fn() }));

const { GET } = await import("./route");

const verified = { data: { user: { id: "u1" } }, error: null };
const land = async (query: string) => (await GET(new Request(`https://home.test/auth/callback${query}`))).headers.get("location");

beforeEach(() => {
  exchangeCodeForSession.mockReset().mockResolvedValue(verified);
  verifyOtp.mockReset().mockResolvedValue(verified);
  recordTermsAcceptance.mockReset();
});

describe("where an emailed link lands", () => {
  it("signs in from a token hash, which needs nothing from the browser that asked", async () => {
    expect(await land("?token_hash=h1&type=recovery&next=%2Freset-password")).toBe("https://home.test/reset-password");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "h1", type: "recovery" });
    expect(await land("?token_hash=h2&type=email&next=%2Fwelcome")).toBe("https://home.test/welcome");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("still exchanges a code, as Google sign-in sends", async () => {
    expect(await land("?code=c1&next=%2Ftoday")).toBe("https://home.test/today");
    expect(exchangeCodeForSession).toHaveBeenCalledWith("c1");
  });

  it("refuses a used link, and a kind of link WonderHome never emails", async () => {
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: "otp_expired" } });
    expect(await land("?token_hash=h1&type=email")).toBe("https://home.test/sign-in?error=link");
    verifyOtp.mockClear();
    expect(await land("?token_hash=h1&type=magiclink")).toBe("https://home.test/sign-in?error=link");
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("never forwards to another site", async () => {
    expect(await land("?token_hash=h1&type=email&next=https%3A%2F%2Fexample.com")).toBe("https://home.test/");
  });

  it("takes a new account back to its invitation, and keeps it when the link was already used", async () => {
    expect(await land("?token_hash=h1&type=email&next=%2Finvite%2Fabc")).toBe("https://home.test/invite/abc");
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: "otp_expired" } });
    expect(await land("?token_hash=h1&type=email&next=%2Finvite%2Fabc")).toBe("https://home.test/sign-in?error=link&next=%2Finvite%2Fabc");
  });

  it("records the terms for a first Google sign-in only", async () => {
    const google = (created_at: string) => ({ data: { user: { id: "u1", created_at, app_metadata: { provider: "google" } } }, error: null });
    exchangeCodeForSession.mockResolvedValue(google("2026-01-01T00:00:00Z"));
    await land("?code=c1");
    expect(recordTermsAcceptance).not.toHaveBeenCalled();
    exchangeCodeForSession.mockResolvedValue(google(new Date().toISOString()));
    await land("?code=c2");
    expect(recordTermsAcceptance).toHaveBeenCalledWith({}, "u1", "google");
  });
});
