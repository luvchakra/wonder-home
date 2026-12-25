/** The doors a scenario uses: HomeTalk's own route, and HomeSend's share sheet. */
import { randomUUID } from "node:crypto";

const cookieHeader = (person) => person.cookies().map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join("; ");

/** One HomeTalk turn, typed or spoken, as the app sends it. */
export async function say(app, family, step) {
  const started = Date.now();
  const response = await fetch(`${app.url}/api/v1/households/${family.householdId}/conversation`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookieHeader(family.people[step.as]), origin: app.url, "idempotency-key": randomUUID() },
    body: JSON.stringify({ utterance: step.say, channel: step.voice ? "voice" : "text", ...(step.voice ? { transcriptConfidence: step.heard ?? 0.92 } : {}) }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await response.json().catch(() => null);
  const reply = body?.reply ?? body?.data?.reply;
  // One sentence with several requests gets a reply for each; the screen shows them all.
  const replies = body?.replies ?? body?.data?.replies ?? (reply ? [reply] : []);
  return {
    ms: Date.now() - started,
    text: replies.map((r) => r.text).join("\n") || `[HTTP ${response.status}] ${body?.error?.message ?? "no answer"}`,
    did: reply?.proposal ?? null,
    action: reply?.action?.status ?? null,
    failed: !response.ok || !reply,
  };
}

/** Something sent in through the share sheet: pasted words, or a picture. Waits until HomeSend has settled it. */
export async function send(app, family, step) {
  const started = Date.now();
  const before = new Set((await family.rows("home_send_items", "id")).map((item) => item.id));
  const form = new FormData();
  if (step.send) form.set("text", step.send);
  if (step.picture) form.set("photo", new File([step.picture.bytes], step.picture.name, { type: step.picture.type }));
  const response = await fetch(`${app.url}/api/v1/intake/share`, {
    method: "POST",
    headers: { cookie: cookieHeader(family.people[step.as]), origin: app.url },
    body: form,
    redirect: "manual",
    signal: AbortSignal.timeout(180_000),
  });
  const where = response.headers.get("location") ?? "";
  // The answer comes back before the work is over: matching a payment, or adding an entry, goes on after it.
  const SETTLE_MS = 6_000;
  let items = [];
  let changes = [];
  for (const until = Date.now() + SETTLE_MS; ; await new Promise((resolve) => setTimeout(resolve, 300))) {
    items = (await family.rows("home_send_items")).filter((item) => !before.has(item.id));
    changes = await family.rows("homesend_changes");
    const settled = (item) => item.archive_reason || item.failure_reason || changes.some((change) => change.intake_id === item.id);
    if ((items.length && items.every(settled)) || Date.now() > until) break;
  }
  const lines = items.map((item) => {
    const mine = changes.filter((change) => change.intake_id === item.id);
    const made = mine.map((change) => `${change.change_type} ${change.domain} (${change.confirmation_state})`).join(", ");
    return `read as ${item.classified_kind ?? "nothing"}; status ${item.status}${item.archive_reason ? `, set aside: ${item.archive_reason}` : ""}${item.failure_reason ? `, failed: ${item.failure_reason}` : ""}; ${made || "nothing added"}`;
  });
  return { ms: Date.now() - started, text: lines.join("\n") || `[HTTP ${response.status}] ${where}`, items, failed: response.status !== 303 || /shareError/.test(where) || items.length === 0 };
}
