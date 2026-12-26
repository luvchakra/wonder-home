/**
 * Stands between the app and the paid AI, so a run can never spend more than
 * it was allowed (owner, 2026-12-24: nothing that costs without a yes).
 *
 *   count   nothing leaves this machine. Every call the app would have made
 *           is measured and refused, and the app answers from its own rules.
 *           This is how the cost of a real run is worked out, free.
 *   live    calls go to Anthropic with the real key, which only this process
 *           holds, until the budget would be passed; then every call is refused.
 */
import { createServer } from "node:http";

/** US dollars per million tokens (Anthropic price list, checked 2026-12-10). */
const PRICES = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5-6": { input: 4, output: 20 },
};
/** A model with no price here is counted as the dearest one, never as free. */
const DEAREST = PRICES["claude-opus-5-6"];
const priceOf = (model) => PRICES[model] ?? DEAREST;

/** Deliberately high: English is nearer four characters a token, JSON and Hindi fewer. */
const tokensIn = (text) => Math.ceil(text.length / 3);
/** An image is billed by its size, not by the length of its encoding. */
const IMAGE_TOKENS = 1600;

export function costOf(model, usage) {
  const price = priceOf(model);
  const input = (usage.input_tokens ?? 0) + 1.25 * (usage.cache_creation_input_tokens ?? 0) + 0.1 * (usage.cache_read_input_tokens ?? 0);
  return (input * price.input + (usage.output_tokens ?? 0) * price.output) / 1e6;
}

/** What a request will weigh before it is sent: every input token at full price, images by size. */
export function measureRequest(body) {
  let images = 0;
  const text = JSON.stringify(body, (key, value) => {
    if (key === "source" && value?.type === "base64") {
      images += 1;
      return null;
    }
    return value;
  });
  return tokensIn(text) + images * IMAGE_TOKENS;
}

/** Adds up what a streamed answer says it used; the last figure for each count stands. */
function usageOfStream(text) {
  const usage = {};
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:") || !line.includes('"usage"')) continue;
    try {
      const event = JSON.parse(line.slice(5));
      Object.assign(usage, event.message?.usage ?? event.usage ?? {});
    } catch {
      // A line cut mid-way carries no count; the ones around it do.
    }
  }
  return usage;
}

export async function startMeter({ mode, budget = 0, key = "", upstream = "https://api.anthropic.com" }) {
  if (mode === "live" && !(budget > 0)) throw new Error("A live run needs a budget in dollars.");
  if (mode === "live" && !key) throw new Error("A live run needs WONDERHOME_AI_KEY.");
  const calls = [];
  let spent = 0;
  let reserved = 0;
  let refused = 0;

  const refuse = (response, message) => {
    // The SDK would try again; asked not to, the app goes straight to its own rules.
    response.writeHead(503, { "content-type": "application/json", "x-should-retry": "false" });
    response.end(JSON.stringify({ type: "error", error: { type: "api_error", message } }));
  };

  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    let body;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return refuse(response, "ai-tester: not a model call");
    }
    const input = measureRequest(body);
    const call = { at: Date.now(), model: body.model, input, maxOutput: body.max_tokens ?? 0, output: 0, cost: 0 };
    if (mode === "count") {
      calls.push(call);
      return refuse(response, "ai-tester: counting only, nothing is sent");
    }
    // The most this call could cost, kept aside until it says what it did cost, so calls in flight together can't pass the budget.
    const most = costOf(body.model, { input_tokens: 1.25 * input, output_tokens: call.maxOutput });
    if (spent + reserved + most > budget) {
      refused += 1;
      return refuse(response, "ai-tester: the budget for this run is used up");
    }
    reserved += most;
    calls.push(call);
    // Until the answer says otherwise, a call is taken to have cost the most it could.
    let cost = most;
    try {
      const headers = { "content-type": "application/json", "x-api-key": key, "anthropic-version": request.headers["anthropic-version"] ?? "2023-06-01" };
      if (request.headers["anthropic-beta"]) headers["anthropic-beta"] = request.headers["anthropic-beta"];
      const answer = await fetch(`${upstream}${request.url}`, { method: request.method, headers, body: raw });
      const type = answer.headers.get("content-type") ?? "application/json";
      const outHeaders = { "content-type": type };
      for (const name of ["request-id", "retry-after", "x-should-retry"]) if (answer.headers.get(name)) outHeaders[name] = answer.headers.get(name);
      response.writeHead(answer.status, outHeaders);
      let text = "";
      const decoder = new TextDecoder();
      for await (const chunk of answer.body) {
        text += decoder.decode(chunk, { stream: true });
        response.write(chunk);
      }
      response.end();
      if (!answer.ok) {
        cost = 0;
        call.error = `${answer.status} ${text.slice(0, 200)}`;
      } else {
        const usage = type.includes("event-stream") ? usageOfStream(text) : (JSON.parse(text).usage ?? {});
        if (usage.output_tokens !== undefined) {
          cost = costOf(body.model, usage);
          Object.assign(call, { input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), output: usage.output_tokens });
        }
      }
    } catch (error) {
      call.error = error.message;
      if (response.headersSent) response.end();
      else refuse(response, `ai-tester: ${error.message}`);
    } finally {
      reserved -= most;
      spent += cost;
      call.cost = cost;
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    summary: () => ({ mode, budget, spent, calls: calls.length, refused, failed: calls.filter((c) => c.error).length }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
