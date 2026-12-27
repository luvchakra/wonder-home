import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLogSink } from "../observability/logger";
import { listEmailsInPortal, PORTAL_EMAILS_URL, portalRecipients } from "./owner-emails";

const ENV = { PORTAL_EMAIL_KEY: "k".repeat(43) };
const answers = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
const staff = {
  from: () => ({ select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: [{ profile_id: "one" }, { profile_id: "two" }] }) }) }) }) }),
  auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } },
} as unknown as SupabaseClient;

beforeEach(() => setLogSink(() => {}));
afterEach(() => setLogSink(null));

describe("the owner's addresses, from the portal", () => {
  it("sends to exactly the addresses the portal gives", async () => {
    const ask = answers({ ok: true, to: ["new@example.com", " second@example.com ", "new@example.com"] });
    expect(await portalRecipients("app-broke", ENV, ask)).toEqual(["new@example.com", "second@example.com"]);
    const [url, init] = ask.mock.calls[0]!;
    expect(url).toBe(PORTAL_EMAILS_URL);
    expect(init).toMatchObject({ method: "POST", redirect: "error", body: '{"send":"app-broke"}', headers: { authorization: `Bearer ${ENV.PORTAL_EMAIL_KEY}` } });
  });

  it("tells an email switched off from an answer it can't use", async () => {
    expect(await portalRecipients("app-broke", ENV, answers({ ok: true, to: [] }))).toEqual([]);
    for (const bad of [{ ok: false }, { ok: true }, { ok: true, to: "a@example.com" }, { ok: true, to: ["a@example.com", "not an address"] }, { ok: true, to: ["a@example.com,b@example.com"] }]) {
      expect(await portalRecipients("app-broke", ENV, answers(bad)), JSON.stringify(bad)).toBeNull();
    }
    expect(await portalRecipients("app-broke", ENV, answers({ ok: true, to: [] }, 500))).toBeNull();
    expect(await portalRecipients("app-broke", ENV, async () => Promise.reject(new TypeError("down")))).toBeNull();
  });

  it("asks nobody without a key, or on the test site", async () => {
    const ask = answers({ ok: true, to: ["a@example.com"] });
    expect(await portalRecipients("app-broke", {}, ask)).toBeNull();
    expect(await portalRecipients("app-broke", { ...ENV, WONDERHOME_ENV: "test" }, ask)).toBeNull();
    expect(await listEmailsInPortal(staff, {}, ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("lists every email with today's addresses, and members' emails as fixed", async () => {
    const ask = answers({ ok: true });
    expect(await listEmailsInPortal(staff, ENV, ask)).toBe(true);
    const { emails } = JSON.parse(String(ask.mock.calls[0]![1]!.body)) as { emails: { id: string; to?: string[]; fixed?: string }[] };
    expect(emails.filter((email) => email.to).map((email) => email.id)).toEqual(["app-broke", "helper-jobs-stopped", "ai-key-refused"]);
    for (const email of emails) expect(email.to ?? email.fixed).toEqual(email.to ? ["one@example.com", "two@example.com"] : expect.any(String));
  });
});
