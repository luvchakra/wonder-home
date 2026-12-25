/** What the HomeTalk screen asks for to see a reply as it is written; the server's half is `_lib/reply-stream.ts`. */
export const REPLY_STREAM_TYPE = "application/x-ndjson";

/**
 * Reads a HomeTalk answer, however it came: as lines while it is written, or
 * as one JSON answer (a refusal before the turn began). `onWords` gets the
 * whole reply so far each time there is more of it.
 */
// The payload is the conversation route's own, read by the caller exactly as `response.json()` was.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readReply(response: Response, onWords: (text: string) => void): Promise<{ ok: boolean; payload: any }> {
  if (!response.body || !(response.headers.get("content-type") ?? "").includes(REPLY_STREAM_TYPE)) {
    return { ok: response.ok, payload: await response.json() };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let last: { status: number; body: unknown } | null = null;
  const take = (line: string) => {
    if (!line.trim()) return;
    const entry = JSON.parse(line) as { words?: string; status?: number; body?: unknown };
    if (typeof entry.words === "string") onWords(entry.words);
    else if (typeof entry.status === "number") last = { status: entry.status, body: entry.body };
  };
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    lines.forEach(take);
    if (done) break;
  }
  take(rest);
  const settled = last as { status: number; body: unknown } | null;
  // Cut off before the last line: a failure to try again, with the same key, never half a reply kept as whole.
  return settled ? { ok: settled.status >= 200 && settled.status < 300, payload: settled.body } : { ok: false, payload: null };
}
