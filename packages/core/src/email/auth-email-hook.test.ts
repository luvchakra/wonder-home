import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { hi } from "../i18n/messages/hi";
import { authCallback, authEmailHookSecret, testSiteHookSecret } from "./auth-email";
import { handleAuthEmailHook, TEST_SITE_ORIGIN } from "./auth-email-hook";
import type { OutgoingMail, SendResult } from "./mailer";

const key = Buffer.from("a-key-for-this-test-only-32-bytes").toString("base64");
const secret = authEmailHookSecret({ WONDERHOME_AUTH_EMAIL_HOOK_SECRET: `v1,whsec_${key}` });
const origin = "https://home.test";

function call(body: unknown, signWith = key) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(signWith, "base64")).update(`m1.${timestamp}.${raw}`).digest("base64");
  return new Request(`${origin}/api/v1/auth/email-hook`, { method: "POST", body: raw, headers: { "webhook-id": "m1", "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` } });
}
const ask = (kind: string, data: object = {}, user: object = {}) => ({ user: { email: "a@family.test", ...user }, email_data: { token: "123456", token_hash: "h1", token_new: "", token_hash_new: "", redirect_to: "", email_action_type: kind, site_url: "https://elsewhere.test", ...data } });

async function run(request: Request, result: SendResult | "slow" = { ok: true }, over: object = {}) {
  const sent: OutgoingMail[] = [];
  const defer = vi.fn();
  const failed = vi.fn();
  const mailer = { send: async (mail: OutgoingMail) => (sent.push(mail), result === "slow" ? new Promise<SendResult>((resolve) => setTimeout(() => resolve({ ok: true }), 60)) : result) };
  const response = await handleAuthEmailHook(request, { secret, mailer, origin, defer, failed, waitMs: 20, retryMs: [1, 1], ...over });
  return { status: response.status, body: await response.json(), sent, defer, failed };
}

describe("the sign-in emails Supabase hands over", () => {
  it("sends a password reset with a link that works in any browser", async () => {
    const { status, sent } = await run(call(ask("recovery", { redirect_to: `${origin}/auth/callback?next=%2Freset-password` })));
    expect(status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("a@family.test");
    expect(sent[0]!.text).toContain(`${origin}/auth/callback?token_hash=h1&type=recovery&next=%2Freset-password`);
  });

  it("sends a sign-up confirmation on to setting up the household, and never links to another site", async () => {
    const { sent } = await run(call(ask("signup", { redirect_to: "https://evil.test/auth/callback?next=%2Fphish" })));
    expect(sent[0]!.text).toContain("type=email&next=%2Fwelcome");
    expect(sent[0]!.text).not.toContain("evil.test");
    expect(sent[0]!.text).not.toContain("elsewhere.test");
  });

  it("writes in the language the person was reading, right to left where that is how it is read", async () => {
    const { sent } = await run(call(ask("signup", { redirect_to: authCallback(origin, "/welcome", "hi") })));
    expect(sent[0]!.subject).toContain(hi["account.confirm.subject"]);
    expect(sent[0]!.html).toContain('<html lang="hi" dir="ltr">');
    expect(sent[0]!.text).toContain("type=email&next=%2Fwelcome");
    const arabic = await run(call(ask("recovery", { redirect_to: authCallback(origin, "/reset-password", "ar") })));
    expect(arabic.sent[0]!.html).toContain('<html lang="ar" dir="rtl">');
    const unknown = await run(call(ask("recovery", { redirect_to: `${origin}/auth/callback?lang=xx` })));
    expect(unknown.sent[0]!.subject).toMatch(/^Set a new WonderHome password \(#[0-9a-f]{4}\)$/);
  });

  it("gives each address of an email change its own token (Supabase's names are crossed over)", async () => {
    const { sent } = await run(call(ask("email_change", { token_hash: "for-new", token_hash_new: "for-current" }, { new_email: "b@family.test" })));
    expect(sent.find((mail) => mail.to === "b@family.test")!.text).toContain("token_hash=for-new");
    expect(sent.find((mail) => mail.to === "a@family.test")!.text).toContain("token_hash=for-current");
  });

  it("refuses a call it can't verify, and every call when no key is set", async () => {
    const wrong = await run(call(ask("recovery"), Buffer.from("another-key").toString("base64")));
    expect([wrong.status, wrong.sent.length]).toEqual([401, 0]);
    expect((await run(call(ask("recovery")), { ok: true }, { secret: null })).status).toBe(401);
  });

  it("sends the test site's emails under its own key: linked to it, marked as its own, to its testers only", async () => {
    const testKey = Buffer.from("the-test-sites-own-key-32-bytes!").toString("base64");
    const testSite = { secret: testSiteHookSecret({ WONDERHOME_TEST_AUTH_EMAIL_HOOK_SECRET: `v1,whsec_${testKey}` }), recipients: new Set(["a@family.test"]) };
    const asked = ask("recovery", { redirect_to: `${TEST_SITE_ORIGIN}/auth/callback?next=%2Freset-password` });
    const own = await run(call(asked, testKey), { ok: true }, { testSite });
    expect(own.status).toBe(200);
    expect(own.sent[0]!.subject).toMatch(/^\[Test site\] Set a new WonderHome password/);
    expect(own.sent[0]!.text).toContain(`${TEST_SITE_ORIGIN}/auth/callback?token_hash=h1`);
    expect(own.sent[0]!.html).not.toContain(origin);
    expect((await run(call(ask("signup", {}, { email: "A+try1@family.test" }), testKey), { ok: true }, { testSite })).status).toBe(200);

    const stranger = await run(call(ask("signup", {}, { email: "b@family.test" }), testKey), { ok: true }, { testSite });
    expect([stranger.status, stranger.sent.length]).toEqual([403, 0]);
    // Production's own key keeps its own links, and no key set for the test site refuses it.
    const live = await run(call(ask("signup")), { ok: true }, { testSite });
    expect(live.sent[0]!.subject).not.toContain("Test site");
    expect(live.sent[0]!.text).toContain(`${origin}/auth/callback`);
    expect((await run(call(asked, testKey), { ok: true }, { testSite: { ...testSite, secret: null } })).status).toBe(401);
  });

  it("reports a refused or unset mailbox, so sign-up can say so", async () => {
    const refused = await run(call(ask("signup")), { ok: false, reason: "rejected" });
    expect(refused.status).toBe(500);
    expect(refused.body).toEqual({ error: { http_code: 500, message: "The email could not be sent." } });
    expect((await run(call(ask("signup")), { ok: true }, { mailer: null })).status).toBe(500);
  });

  it("tries again when the mail server fails, and reports a failure that stays", async () => {
    const { sent, failed } = await run(call(ask("signup")), { ok: false, reason: "unreachable" }, { waitMs: 500 });
    expect(sent).toHaveLength(3);
    expect(failed).toHaveBeenCalledExactlyOnceWith("unreachable");
    expect((await run(call(ask("signup")), { ok: false, reason: "rejected" })).failed).not.toHaveBeenCalled();
    expect((await run(call(ask("signup")), { ok: true }, { mailer: null })).failed).toHaveBeenCalledWith("no_mailbox");
  });

  it("answers in time when the mail server is slow, and lets the email finish", async () => {
    const { status, defer } = await run(call(ask("signup")), "slow");
    expect(status).toBe(200);
    expect(defer).toHaveBeenCalledOnce();
  });

  it("sends nothing for a kind it doesn't know", async () => {
    const { status, sent } = await run(call(ask("something_new")));
    expect([status, sent.length]).toEqual([422, 0]);
  });
});
