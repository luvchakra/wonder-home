import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => undefined }),
  headers: async () => new Headers({ host: "home.world.test", "x-forwarded-proto": "https" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@wonderhome/core/config/auth-providers", () => ({ googleAuthEnabled: () => true, phoneAuthEnabled: () => false }));

/**
 * Google remembers who signed in last and, unless asked not to, signs them
 * straight back in. After logging out that left no way to choose another
 * account.
 */
describe("Continue with Google", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.world.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_ci_placeholder_key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("asks which account to use, and still comes back to where the person was going", async () => {
    const { signInWithGoogle } = await import("./actions");
    const form = new FormData();
    form.set("next", "/bills");
    const sent = await signInWithGoogle({}, form).then(
      () => "",
      (error: Error) => error.message.replace(/^redirect:/, ""),
    );

    const url = new URL(sent);
    expect(url.origin + url.pathname).toBe("https://project.world.test/auth/v1/authorize");
    expect(url.searchParams.get("provider")).toBe("google");
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("redirect_to")).toContain("/auth/callback?next=%2Fbills");
  });
});
