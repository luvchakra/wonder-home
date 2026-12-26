import { describe, expect, it, vi } from "vitest";

import { createSpeechEngine, type FromWorker, type ToWorker } from "./engine";
import { deviceSpeechSpeaks, SPEECH_MODEL } from "./model";

function fakeWorker() {
  const workers: { sent: ToWorker[]; say: (message: FromWorker) => void; worker: Worker }[] = [];
  const start = () => {
    const sent: ToWorker[] = [];
    const worker = { postMessage: (message: ToWorker) => sent.push(message), terminate: vi.fn() } as unknown as Worker;
    workers.push({ sent, worker, say: (data) => worker.onmessage!({ data } as MessageEvent) });
    return worker;
  };
  return { start, workers };
}

describe("the device's speech engine", () => {
  it("starts one worker however often it is asked, and tells how far the download is", async () => {
    const { start, workers } = fakeWorker();
    const engine = createSpeechEngine(start);
    const progress = vi.fn();
    const first = engine.load(progress);
    void engine.load();
    expect(workers).toHaveLength(1);
    workers[0]!.say({ type: "progress", percent: 40 });
    workers[0]!.say({ type: "ready" });
    await first;
    expect(progress).toHaveBeenCalledExactlyOnceWith(40);
  });

  it("starts afresh after a failed download", async () => {
    const { start, workers } = fakeWorker();
    const engine = createSpeechEngine(start);
    const first = engine.load();
    workers[0]!.say({ type: "failed", message: "offline" });
    await expect(first).rejects.toThrow("offline");
    const second = engine.load();
    workers[1]!.say({ type: "ready" });
    await second;
  });

  it("matches each answer to what was asked, and a broken reading is not silence", async () => {
    const { start, workers } = fakeWorker();
    const engine = createSpeechEngine(start);
    void engine.load();
    workers[0]!.say({ type: "ready" });
    const [first, second] = [engine.hear(new Float32Array(1)), engine.hear(new Float32Array(2))];
    await Promise.resolve();
    await Promise.resolve();
    workers[0]!.say({ type: "heard", id: 2, text: null });
    workers[0]!.say({ type: "heard", id: 1, text: "milk" });
    await expect(first).resolves.toBe("milk");
    await expect(second).rejects.toThrow();
  });

  it("pins every file to one revision and a hash, and speaks English only", () => {
    for (const file of Object.values(SPEECH_MODEL)) {
      expect(file.url).toMatch(/^https:\/\/huggingface\.co\/[^?]+\/resolve\/[0-9a-f]{40}\//);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(["en-IN", "en", "EN-us"].every(deviceSpeechSpeaks)).toBe(true);
    expect(["hi-IN", "de-DE", "enm"].some(deviceSpeechSpeaks)).toBe(false);
  });
});
