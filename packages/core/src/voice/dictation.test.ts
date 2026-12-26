import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { heardSoFar, LAST_WORDS_MS, NOTHING_HEARD_MS, QUIET_AFTER_WORDS_MS, REVISE_MS, startDictation } from "./dictation";
import type { RecognitionLike } from "./recognition";

const results = (...pieces: (string | [string, number])[]) =>
  pieces.map((piece) => (typeof piece === "string" ? [{ transcript: piece, confidence: 0 }] : [{ transcript: piece[0], confidence: piece[1] }]));

/** A recogniser the test speaks for. Like Chrome's, it says nothing on its own. */
class Fake implements RecognitionLike {
  static last: Fake;
  static refuseToStart = false;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onresult: RecognitionLike["onresult"] = null;
  onerror: RecognitionLike["onerror"] = null;
  onend: RecognitionLike["onend"] = null;
  onstart: RecognitionLike["onstart"] = null;
  start = vi.fn(() => {
    if (Fake.refuseToStart) throw new Error("already started");
  });
  stop = vi.fn();
  abort = vi.fn();
  constructor() {
    Fake.last = this;
  }
  says(...pieces: (string | [string, number])[]) {
    this.onresult?.({ results: results(...pieces) });
  }
}

function begin() {
  const calls = { onReady: vi.fn(), onWords: vi.fn(), onSettling: vi.fn(), onDone: vi.fn(), onRevised: vi.fn(), onProblem: vi.fn() };
  const dictation = startDictation({ Recognition: Fake, lang: "en-IN", ...calls });
  return { ...calls, dictation, mic: Fake.last };
}

beforeEach(() => {
  vi.useFakeTimers();
  Fake.refuseToStart = false;
});
afterEach(() => vi.useRealTimers());

describe("what has been heard so far", () => {
  it("joins every stretch, settled or not", () => {
    expect(heardSoFar(results(["Add milk", 0.9], " and egg"), "en-IN")).toEqual({ text: "Add milk and egg", confidence: 0.9 });
  });

  it("does not repeat the words Android's Chrome starts again from the first one", () => {
    expect(heardSoFar(results("add", "add milk", "Add milk and eggs"), "en-IN").text).toBe("Add milk and eggs");
    expect(heardSoFar(results("add", "address book"), "en-IN").text).toBe("add address book");
  });

  it("puts no space inside Chinese, and is unsure without a confidence", () => {
    expect(heardSoFar(results("买牛奶", "和鸡蛋"), "zh-CN")).toEqual({ text: "买牛奶和鸡蛋", confidence: 0.5 });
  });
});

describe("speaking into the box", () => {
  it("asks for words as they are said, through pauses", () => {
    const { mic } = begin();
    expect(mic).toMatchObject({ continuous: true, interimResults: true, lang: "en-IN" });
  });

  it("shows words while they are being said", () => {
    const { mic, onReady, onWords, onDone } = begin();
    expect(onReady).not.toHaveBeenCalled();
    mic.onstart?.();
    expect(onReady).toHaveBeenCalledOnce();
    mic.says("add");
    mic.says("add milk");
    expect(onWords.mock.calls).toEqual([["add"], ["add milk"]]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("hands the words over the moment Stop is pressed, without waiting for the browser", () => {
    const { mic, dictation, onDone, onSettling } = begin();
    mic.onstart?.();
    mic.says("add milk");
    dictation.stop();
    expect(onDone).toHaveBeenCalledExactlyOnceWith({ text: "add milk", confidence: 0.5 });
    expect(onSettling).not.toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalledOnce();
  });

  it("offers the browser's polished sentence afterwards, then lets go", () => {
    const { mic, dictation, onDone, onRevised, onProblem } = begin();
    mic.says("add milk");
    dictation.stop();
    mic.says(["Add milk.", 0.95]);
    expect(onRevised).toHaveBeenCalledExactlyOnceWith({ text: "Add milk.", confidence: 0.95 });
    vi.advanceTimersByTime(REVISE_MS);
    mic.says("something else");
    mic.onend?.();
    expect(onRevised).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledOnce();
    expect(onProblem).not.toHaveBeenCalled();
  });

  it("gives the last sounds a moment when Stop comes before any word", () => {
    const { mic, dictation, onSettling, onDone, onProblem } = begin();
    mic.onstart?.();
    dictation.stop();
    expect(onSettling).toHaveBeenCalledOnce();
    mic.says(["Hello", 0.8]);
    expect(onDone).toHaveBeenCalledExactlyOnceWith({ text: "Hello", confidence: 0.8 });
    vi.advanceTimersByTime(60_000);
    expect(onProblem).not.toHaveBeenCalled();
  });

  it("says so when no words came at all", () => {
    const { mic, dictation, onProblem } = begin();
    mic.onstart?.();
    dictation.stop();
    vi.advanceTimersByTime(LAST_WORDS_MS);
    expect(onProblem).toHaveBeenCalledExactlyOnceWith("no_words");
    mic.onend?.();
    expect(onProblem).toHaveBeenCalledOnce();
  });

  it("does not claim to have listened when Stop comes before the microphone opened", () => {
    const { dictation, onProblem, onSettling } = begin();
    dictation.stop();
    expect(onProblem).toHaveBeenCalledExactlyOnceWith("failed");
    expect(onSettling).not.toHaveBeenCalled();
  });

  it("finishes by itself after a pause, and gives up on a silent microphone", () => {
    const spoke = begin();
    spoke.mic.says("add milk");
    vi.advanceTimersByTime(QUIET_AFTER_WORDS_MS - 1);
    spoke.mic.says("add milk and eggs");
    vi.advanceTimersByTime(QUIET_AFTER_WORDS_MS - 1);
    expect(spoke.onDone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(spoke.onDone).toHaveBeenCalledOnce();

    const silent = begin();
    silent.mic.onstart?.();
    vi.advanceTimersByTime(NOTHING_HEARD_MS + LAST_WORDS_MS);
    expect(silent.onProblem).toHaveBeenCalledExactlyOnceWith("no_words");
  });

  it("does not hurry someone still answering the browser's microphone question", () => {
    const { onProblem } = begin();
    vi.advanceTimersByTime(10 * NOTHING_HEARD_MS);
    expect(onProblem).not.toHaveBeenCalled();
  });

  it.each([
    ["not-allowed", "denied"],
    ["service-not-allowed", "denied"],
    ["network", "no_service"],
    ["language-not-supported", "no_service"],
    ["audio-capture", "failed"],
    ["no-speech", "no_words"],
  ])("tells the person about %s, once", (error, problem) => {
    const { mic, onProblem } = begin();
    mic.onerror?.({ error });
    mic.onend?.();
    expect(onProblem).toHaveBeenCalledExactlyOnceWith(problem);
  });

  it("keeps the words when the connection drops or the browser stops listening", () => {
    const dropped = begin();
    dropped.mic.says("add milk");
    dropped.mic.onerror?.({ error: "network" });
    dropped.mic.onend?.();
    expect(dropped.onDone).toHaveBeenCalledOnce();
    expect(dropped.onProblem).not.toHaveBeenCalled();

    const ended = begin();
    ended.mic.says("add milk");
    ended.mic.onend?.();
    expect(ended.onDone).toHaveBeenCalledOnce();
  });

  it("hands over nothing once cancelled, and reports a recogniser that will not start", () => {
    const { mic, dictation, onDone, onProblem } = begin();
    mic.says("add milk");
    dictation.cancel();
    mic.says("add milk and eggs");
    mic.onend?.();
    vi.advanceTimersByTime(60_000);
    expect(onDone).not.toHaveBeenCalled();
    expect(onProblem).not.toHaveBeenCalled();

    Fake.refuseToStart = true;
    const stuck = begin();
    vi.advanceTimersByTime(0);
    expect(stuck.onProblem).toHaveBeenCalledExactlyOnceWith("failed");
  });
});
