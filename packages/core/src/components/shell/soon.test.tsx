import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));

const { NotificationsBell } = await import("./notifications-bell");
const { ViewerAvatar } = await import("./viewer-menu-face");
type Viewer = Parameters<typeof ViewerAvatar>[0]["viewer"];

const words = (html: string) => html.replace(/<!--.*?-->|<script.*?<\/script>/g, "").replace(/<[^>]+>/g, "");

describe("a shell value the page doesn't wait for", () => {
  it("draws the bell before its count is read, and the count when it arrives", async () => {
    let arrive!: (count: number) => void;
    const stream = await renderToReadableStream(createElement(NotificationsBell, { unread: new Promise<number>((resolve) => (arrive = resolve)) }));
    const reader = stream.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(words(first)).toBe("Notifications");

    arrive(3);
    let rest = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value);
    expect(words(rest)).toContain(", 3 unread");
  });

  it("says nothing extra when nothing is unread, and takes a count already here", async () => {
    const drawn = async (unread: number) => words(await new Response(await renderToReadableStream(createElement(NotificationsBell, { unread }))).text());
    expect(await drawn(0)).toBe("Notifications");
    expect(await drawn(2)).toBe("Notifications, 2 unread");
  });

  it.each([
    ["no photo", undefined],
    ["a photo that could not be signed", Promise.resolve(null)],
  ])("shows initials for %s, never a broken picture", async (_, avatarUrl) => {
    const viewer = { displayName: "Asha Rao", roleLabel: "Admin", householdName: "Rao", avatarUrl } as Viewer;
    const html = await new Response(await renderToReadableStream(createElement(ViewerAvatar, { viewer }))).text();
    expect(html).not.toContain("<img");
    expect(words(html)).toContain("AR");
  });
});
