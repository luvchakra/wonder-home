import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { log } from "../observability/logger";
import { TERMS_VERSION, justCreated, recordTermsAcceptance } from "./terms";

const now = Date.parse("2026-12-25T06:00:00Z");

describe("recording that a new account agreed to the terms (HOME-34)", () => {
  it("counts only a sign-in that made the account", () => {
    expect(justCreated({ created_at: "2026-12-25T05:59:30Z" }, now)).toBe(true);
    expect(justCreated({ created_at: "2026-12-24T05:59:30Z" }, now)).toBe(false);
    expect(justCreated({}, now)).toBe(false);
  });

  it("writes the version, and leaves an earlier record as it was", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const admin = { from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient;
    expect(await recordTermsAcceptance(admin, "u1", "google")).toBe(true);
    expect(upsert).toHaveBeenCalledWith({ user_id: "u1", version: TERMS_VERSION, method: "google" }, { onConflict: "user_id,version", ignoreDuplicates: true });
  });

  it("never stops a sign-up", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const refused = { from: () => ({ upsert: async () => ({ error: { code: "42P01" } }) }) } as unknown as SupabaseClient;
    const broken = { from: () => { throw new Error("down"); } } as unknown as SupabaseClient;
    expect(await recordTermsAcceptance(refused, "u1", "email")).toBe(false);
    expect(await recordTermsAcceptance(broken, "u1", "email")).toBe(false);
    expect(error).toHaveBeenCalledTimes(2);
  });
});
