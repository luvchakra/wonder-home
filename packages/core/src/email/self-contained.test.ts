import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as string[]);
// The real message builder, writing to memory in place of a mail server.
vi.mock("nodemailer", async (original) => {
  const { createTransport } = await original<typeof import("nodemailer")>();
  return {
    createTransport: () => {
      const memory = createTransport({ streamTransport: true, buffer: true });
      return {
        close: () => undefined,
        async sendMail(mail: Parameters<typeof memory.sendMail>[0]) {
          const info = await memory.sendMail(mail);
          sent.push(String(info.message));
          return info;
        },
      };
    },
  };
});

import { platformKeyMail } from "../ai/platform-key-alert";
import { inviteEmail } from "../identity/invite-email";
import { notificationMail } from "../notifications/email";
import { crashMail } from "../observability/crash-alerts";
import { en } from "../i18n/messages/en";
import { translator } from "../i18n/translate";
import { accountMail, authEmails, testMail, type AccountEvent } from "./auth-email";
import { EMAIL_ART } from "./art";
import { inlineArtOf } from "./inline-art";
import { smtpMailer } from "./mailer";

const origin = "https://home.wonderapps.biz";
const to = "asha@example.com";
const now = new Date("2026-12-25T12:00:00Z");
const signIn = (kind: string) => authEmails({ user: { email: to, new_email: "new@example.com" }, email_data: { token: "123456", token_hash: "h1", token_hash_new: "h2", redirect_to: null, email_action_type: kind } }, origin)![0]!.html;

const reader = { t: translator("en", en), lang: "en" };
const ACCOUNT: Record<string, AccountEvent> = {
  "password changed": { kind: "password_changed" },
  "deletion scheduled": { kind: "deletion_scheduled", date: "25 January 2027", household: "Arora Home", closesHome: true },
  "deletion called off": { kind: "deletion_called_off" },
  "deletion done": { kind: "deletion_done", household: "Arora Home", closesHome: false, signInGone: true },
};

/** Every email WonderHome writes, by the file that writes it. A new writer must be added here. */
const EMAILS: Record<string, Record<string, string>> = {
  "email/auth-email.ts": {
    ...Object.fromEntries(["signup", "recovery", "magiclink", "invite", "email_change", "reauthentication", "password_changed_notification"].map((kind) => [kind, signIn(kind)])),
    test: testMail(to, origin).html,
    ...Object.fromEntries(Object.entries(ACCOUNT).map(([name, event]) => [name, accountMail(to, event, reader, origin).html])),
  },
  "notifications/email.ts": {
    reminder: notificationMail({ title: "Electricity", body: "Due tomorrow", url: "/bills", priority: "normal", tag: "n1", emailWords: { open: "Open", why: "Email is on.", hello: "Hi Asha,", off: "Turn email off" }, emailOff: `${origin}/email-off?t=x` }, to, origin).html,
  },
  "identity/invite-email.ts": {
    invitation: inviteEmail({ to, link: `${origin}/invite/abc`, subject: "Join", greeting: "Hi Asha,", message: "Kunal invited you.", action: "Join", expiry: "7 days.", footer: "Ignore this.", privacy: "Privacy", lang: "en" }).html,
  },
  "ai/platform-key-alert.ts": { "key alert": platformKeyMail({ provider: "google", kind: "key_rejected" }, origin, now, 4).html },
  "observability/crash-alerts.ts": { crash: crashMail({ kind: "server", where: "/bills", what: "TypeError", reference: "1" }, { count: 1, since: now }, origin, now).html },
};

/** What in an email a mail app would have to fetch, or a reader would never see. */
function problemsIn(html: string): string[] {
  const fetched = [
    ...[...html.matchAll(/\s(?:src|srcset|background|poster|data)\s*=\s*["']?([^"'\s>]+)/gi)].map((match) => match[1]!).filter((url) => !/^cid:/i.test(url)),
    ...(html.match(/url\s*\(|@import|@font-face|<(?:link|script|iframe|object|embed|video|audio|svg)\b/gi) ?? []),
  ];
  const hidden = html.match(/display\s*:\s*none|visibility\s*:\s*hidden|mso-hide|opacity\s*:\s*0(?![.\d])|(?:font-size|line-height|max-height|max-width|height|width)\s*:\s*[01](?:px)?\s*(?=[;"'])|\shidden[\s>]|&#8203;|\u200b/gi) ?? [];
  return [...fetched, ...hidden];
}

describe("an email loads nothing from the web and hides nothing", () => {
  for (const [file, mails] of Object.entries(EMAILS)) {
    for (const [name, html] of Object.entries(mails)) {
      it(`${file}: ${name}`, () => {
        expect(problemsIn(html)).toEqual([]);
        // Each picture it shows is one that travels with it.
        const shown = [...html.matchAll(/src="cid:([^"]+)"/g)].map((match) => match[1]);
        expect(inlineArtOf(html).map((art) => art.cid).sort()).toEqual(shown.sort());
      });
    }
  }

  it("covers every file that writes an email", () => {
    const src = fileURLToPath(new URL("..", import.meta.url));
    const writers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
      .filter((path) => /\brenderEmailLayout\(\{|<!doctype html>/i.test(readFileSync(join(src, path), "utf8")))
      .map((path) => relative(src, join(src, path)).replaceAll("\\", "/"));
    expect(writers.filter((path) => path !== "email/layout.ts").sort()).toEqual(Object.keys(EMAILS).sort());
  });

  it("catches a picture from the web, a web font and hidden text", () => {
    expect(problemsIn('<img src="https://x.example/a.png">')).toHaveLength(1);
    expect(problemsIn('<td background="//x.example/a.png">')).toHaveLength(1);
    expect(problemsIn('<div style="background:url(https://x.example/a.png)">')).toHaveLength(1);
    expect(problemsIn('<link href="https://fonts.example/a" rel="stylesheet">')).toHaveLength(1);
    expect(problemsIn('<div style="display:none">preview</div>')).toHaveLength(1);
    expect(problemsIn('<div style="opacity:0">preview</div>')).toHaveLength(1);
    expect(problemsIn('<div style="font-size:1px">preview</div>')).toHaveLength(1);
  });

  it("goes out with its pictures inside it, and stays small", async () => {
    const mailer = smtpMailer({ host: "smtp.example", port: 465, secure: true, user: "connect@wonderapps.biz", password: "not-a-real-password", from: "WonderHome <connect@wonderapps.biz>" });
    expect(await mailer.send(testMail(to, origin))).toEqual({ ok: true });
    const raw = sent[0]!;
    // The part headers alone, so a failure doesn't print the pictures.
    const headers = raw.split(/\r?\n/).filter((line) => /^content-(type|id|disposition):/i.test(line)).join("\n");
    expect(headers).toContain("multipart/alternative");
    expect(headers).toContain("multipart/related");
    for (const name of Object.keys(EMAIL_ART)) expect(headers.toLowerCase()).toContain(`content-id: <${name}@wonderhome>`);
    expect(headers.match(/disposition: inline/gi)).toHaveLength(Object.keys(EMAIL_ART).length);
    expect(raw.length).toBeLessThan(100_000);
  });

  it("carries only pictures too small for Gmail's inbox list to show a paperclip (HUB-36)", () => {
    for (const art of inlineArtOf(testMail(to, origin).html)) expect(art.content.length).toBeLessThanOrEqual(2048);
  });

  it("carries no picture an email doesn't show", () => {
    expect(inlineArtOf("<p>Hello</p>")).toEqual([]);
  });
});
