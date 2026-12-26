import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loudness, startSoundCheck } from "./sound-check";

let level = 0;
let contextState = "running";
const stopTrack = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));

class FakeContext {
  get state() {
    return contextState;
  }
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(level) };
  }
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
  close = async () => undefined;
}

const browser = (userAgentData?: { mobile: boolean }) => {
  vi.stubGlobal("navigator", { userAgentData, mediaDevices: { getUserMedia } });
  vi.stubGlobal("AudioContext", FakeContext);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  level = 0;
  contextState = "running";
  browser({ mobile: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("whether any sound reached the microphone", () => {
  it("measures loudness", () => {
    expect(loudness(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(loudness(new Float32Array())).toBe(0);
  });

  it("tells speech from a silent microphone and from a click", async () => {
    const check = startSoundCheck();
    expect(check.result()).toBe("unknown");
    await vi.advanceTimersByTimeAsync(2000);
    expect(check.result()).toBe("silent");
    level = 0.1;
    await vi.advanceTimersByTimeAsync(100);
    level = 0;
    await vi.advanceTimersByTimeAsync(500);
    expect(check.result()).toBe("silent");
    level = 0.1;
    await vi.advanceTimersByTimeAsync(500);
    expect(check.result()).toBe("sound");
    check.close();
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it("never opens a second microphone on a phone or outside Chromium", async () => {
    for (const agent of [{ mobile: true }, undefined]) {
      browser(agent);
      const check = startSoundCheck();
      await vi.advanceTimersByTimeAsync(1000);
      expect(check.result()).toBe("unknown");
    }
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("does not call a refused or paused measurement silence", async () => {
    getUserMedia.mockRejectedValueOnce(new Error("busy"));
    const refused = startSoundCheck();
    contextState = "suspended";
    const paused = startSoundCheck();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refused.result()).toBe("unknown");
    expect(paused.result()).toBe("unknown");
  });

  it("lets go of a microphone that opens after it was closed", async () => {
    startSoundCheck().close();
    await vi.advanceTimersByTimeAsync(100);
    expect(stopTrack).toHaveBeenCalledOnce();
  });
});
