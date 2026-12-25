import { describe, expect, it } from "vitest";

import { readReply, REPLY_STREAM_TYPE } from "@wonderhome/core/conversation/reply-stream-client";
import { asReplyStream, wantsReplyStream } from "./reply-stream";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The same bytes, one at a time: a line or a character can be cut anywhere on the way. */
function crumbled(response: Response): Response {
  const crumbs = new TransformStream<Uint8Array, Uint8Array>({ transform: (chunk, out) => chunk.forEach((byte) => out.enqueue(new Uint8Array([byte]))) });
  return new Response(response.body!.pipeThrough(crumbs), { headers: response.headers });
}

describe("A HomeTalk reply sent as it is written", () => {
  it("is only for a caller that asks for it", () => {
    expect(wantsReplyStream(new Request("https://x.test", { headers: { accept: REPLY_STREAM_TYPE } }))).toBe(true);
    expect(wantsReplyStream(new Request("https://x.test", { headers: { accept: "*/*" } }))).toBe(false);
  });

  it("arrives in order, however it is cut, and ends with the route's own answer", async () => {
    const shown: string[] = [];
    const response = asReplyStream(async (say) => {
      say("One ₹.");
      say("One ₹.\nTwo 🍛.");
      return json({ reply: { text: "Done" } });
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await readReply(crumbled(response), (text) => shown.push(text))).toEqual({ ok: true, payload: { reply: { text: "Done" } } });
    expect(shown).toEqual(["One ₹.", "One ₹.\nTwo 🍛."]);
  });

  it("keeps a refusal a refusal", async () => {
    const refused = { error: { message: "Too many." } };
    expect(await readReply(asReplyStream(async () => json(refused, 429)), () => {})).toEqual({ ok: false, payload: refused });
    expect(await readReply(json(refused, 401), () => {})).toEqual({ ok: false, payload: refused });
    expect(await readReply(asReplyStream(async () => Promise.reject(new Error("x"))), () => {})).toEqual({ ok: false, payload: null });
  });

  it("treats a reply cut off half way as not answered", async () => {
    const cut = new Response('{"words":"One."}\n', { headers: { "content-type": REPLY_STREAM_TYPE } });
    expect(await readReply(cut, () => {})).toEqual({ ok: false, payload: null });
  });

  it("lets the turn finish when the person has left", async () => {
    let finished = false;
    let go = () => {};
    const wait = new Promise<void>((resolve) => (go = resolve));
    const response = asReplyStream(async (say) => {
      await wait;
      say("One.");
      finished = true;
      return json({});
    });
    await response.body!.cancel();
    go();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(true);
  });
});
