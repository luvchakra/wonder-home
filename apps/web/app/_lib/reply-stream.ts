import { NO_STORE } from "@wonderhome/core/security/cache-policy";

import { REPLY_STREAM_TYPE } from "@wonderhome/core/conversation/reply-stream-client";

/**
 * A HomeTalk reply sent as it is written (14-057): one JSON object a line.
 *
 *   {"words": "…"}                 the reply so far, whole and validated sentences only
 *   {"status": 200, "body": {…}}   the route's own answer, always the last line
 *
 * The status travels in the last line because the response has already begun
 * by the time the turn knows it.
 */
export function wantsReplyStream(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes(REPLY_STREAM_TYPE);
}

export function asReplyStream(answer: (onWords: (text: string) => void) => Promise<Response>): Response {
  const encoder = new TextEncoder();
  // The person stopped waiting or left: the turn still finishes and is kept, with nobody to send it to.
  let gone = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: unknown) => {
        if (gone) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          gone = true;
        }
      };
      try {
        const response = await answer((words) => send({ words }));
        send({ status: response.status, body: await response.json().catch(() => null) });
      } catch {
        send({ status: 500, body: null });
      }
      if (!gone) controller.close();
    },
    cancel() {
      gone = true;
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": `${REPLY_STREAM_TYPE}; charset=utf-8`,
      "cache-control": NO_STORE,
      // Never held back on the way until the whole of it is there.
      "x-accel-buffering": "no",
    },
  });
}
