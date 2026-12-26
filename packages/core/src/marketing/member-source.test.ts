import { describe, expect, it, vi } from "vitest";

import { MEMBER_SOURCES, parseMemberSource, publicPage, sharedLink, sourceOfVisit } from "./member-source";
import { recordMemberSource } from "./member-source-record";

const HOME = "https://home.wonderapps.biz";
const visit = (path: string, referrer = "") => sourceOfVisit(`${HOME}${path}`, referrer);

describe("where a visit came from (HOME-99)", () => {
  it("goes by our own link's tags first", () => {
    expect(visit("/?utm_source=youtube&utm_medium=video&utm_campaign=wh-p1", "https://www.google.com/")).toEqual({
      source: "youtube",
      medium: "video",
      campaign: "wh-p1",
      landing: "/",
    });
    expect(visit("/?utm_source=newsletter").source).toBe("other");
    expect(visit("/?utm_source=direct").source).toBe("other");
  });

  it("counts our own front site as an advert, and our other apps as ours", () => {
    for (const host of ["wonderapps.biz", "www.wonderapps.biz"]) {
      expect(visit("/", `https://${host}/`)).toEqual({ source: "wonderapps", medium: "ad", campaign: "", landing: "/" });
    }
    expect(visit("/", "https://works.wonderapps.biz/")).toEqual({ source: "wonderapps", medium: "", campaign: "", landing: "/" });
    // An older link still carrying tags is counted by them.
    expect(visit("/?utm_source=wonderapps&utm_medium=ad&utm_campaign=merge-pdf", "https://wonderapps.biz/")).toMatchObject({ source: "wonderapps", medium: "ad", campaign: "merge-pdf" });
  });

  it("knows the tags Instagram and Facebook add", () => {
    expect(visit("/?utm_source=ig&utm_medium=social&utm_content=link_in_bio")).toMatchObject({ source: "instagram", medium: "profile", campaign: "bio" });
    expect(visit("/?utm_source=fb").source).toBe("facebook");
  });

  it.each([
    ["https://www.google.com/", "google"],
    ["https://www.google.co.in/", "google"],
    ["android-app://com.google.android.googlequicksearchbox/", "google"],
    ["https://gemini.google.com/", "ai"],
    ["https://chatgpt.com/", "ai"],
    ["https://mail.google.com/", "email"],
    ["https://duckduckgo.com/", "search"],
    ["https://m.youtube.com/", "youtube"],
    ["https://l.instagram.com/", "instagram"],
    ["https://lm.facebook.com/", "facebook"],
    ["https://t.co/", "x"],
    ["https://wonderapps.biz/", "wonderapps"],
    ["https://works.wonderapps.biz/", "wonderapps"],
    ["https://notx.com/", "other"],
    ["", "direct"],
    ["not an address", "direct"],
    [`${HOME}/legal`, "direct"],
    ["https://accounts.google.com/", "direct"],
    ["https://kqxndableyysxqhxiorz.supabase.co/", "direct"],
    ["https://api.razorpay.com/", "direct"],
  ])("reads %s as %s", (referrer, source) => {
    expect(visit("/", referrer).source).toBe(source);
  });

  it.each(["YouTube", "you tube", "a".repeat(100), "someone@example.com"])("keeps nothing of the tag %s", (tag) => {
    const query = new URLSearchParams({ utm_source: tag, utm_medium: tag, utm_campaign: tag });
    expect(visit(`/?${query}`)).toEqual({ source: "direct", medium: "", campaign: "", landing: "/" });
  });

  it("names the first page from our own list, never an id or token", () => {
    expect(visit("/e/secret-token?to=Priya").landing).toBe("/e");
    expect(visit("/careers/1234").landing).toBe("/careers/job");
    expect(visit("/sign-in?next=%2Finvite%2Fsecret").landing).toBe("/invite");
    expect(visit("/bills/1234").landing).toBe("other");
    expect(publicPage("/bills")).toBeNull();
    expect(publicPage("/careers/status")).toBeNull();
  });

  it("tags what a member shares with what it was, not who sent it", () => {
    expect(visit(sharedLink("/e/abc?to=Priya", "event"), "https://web.whatsapp.com/")).toEqual({ source: "share", medium: "member", campaign: "event", landing: "/e" });
    expect(sharedLink("https://x.test/careers/1", "job")).toBe("https://x.test/careers/1?utm_source=share&utm_medium=member&utm_campaign=job");
  });
});

describe("what the server accepts from a browser", () => {
  it("checks each value again", () => {
    expect(parseMemberSource(JSON.stringify({ source: "google", medium: "A B", campaign: "x@y.z", landing: "/bills/1" }))).toEqual({
      source: "google",
      medium: "",
      campaign: "",
      landing: "other",
    });
    for (const bad of [null, "", "{", "[]", 7, JSON.stringify({ source: "unknown" }), `{"source":"google","x":"${"y".repeat(500)}"}`]) {
      expect(parseMemberSource(bad)).toBeNull();
    }
    for (const source of MEMBER_SOURCES) expect(parseMemberSource({ source })?.source).toBe(source);
  });

  const client = (abortSignal: () => Promise<unknown>) => {
    const rpc = vi.fn(() => ({ abortSignal }));
    return { rpc, admin: () => ({ rpc }) as never };
  };

  it("passes on an invitation's fingerprint, never the invitation", async () => {
    const { rpc, admin } = client(async () => ({ error: null }));
    expect(await recordMemberSource(admin, "u1", { source: "direct", landing: "/invite" }, "/invite/tok")).toBe(true);
    const [name, sent] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(name).toBe("record_member_source");
    expect(sent.p_invitation_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sent)).not.toContain("tok");
  });

  it("never throws, whatever is wrong", async () => {
    const sent = { source: "google" };
    expect(await recordMemberSource(client(async () => ({ error: { code: "42883" } })).admin, "u1", sent)).toBe(false);
    expect(await recordMemberSource(client(() => Promise.reject(new Error("down"))).admin, "u1", sent)).toBe(false);
    expect(await recordMemberSource(() => { throw new Error("not set up"); }, "u1", sent)).toBe(false);
    const { rpc, admin } = client(async () => ({ error: null }));
    expect(await recordMemberSource(admin, "u1", "rubbish")).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
});
