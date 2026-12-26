/**
 * Whether any sound reached the microphone while the browser's own recogniser
 * was listening (04-044).
 *
 * The recogniser says "no words" both for a silent microphone and for a speech
 * service that never answered, and the way on differs: check the microphone,
 * or use another browser. This only measures loudness on the device. Nothing
 * is recorded, kept or sent.
 *
 * Computers on Chromium only. A phone gives the microphone to one listener at
 * a time, and Safari may too, so a second one could silence the recogniser.
 */

/** Above room noise; the same bar `capture.ts` uses. */
const LOUD_RMS = 0.015;
const POLL_MS = 50;
/** A click or a cough is shorter than this in all; a spoken word or two is not. */
export const SPEECH_LIKE_MS = 300;

export type SoundCheck = {
  /** `unknown` where nothing could be measured. */
  result: () => "sound" | "silent" | "unknown";
  close: () => void;
};

export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
}

function measurable(): boolean {
  if (typeof navigator === "undefined" || typeof AudioContext === "undefined") return false;
  const { userAgentData } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  return userAgentData?.mobile === false && typeof navigator.mediaDevices?.getUserMedia === "function";
}

/** Call once the recogniser has the microphone, so the browser asks for it only once. */
export function startSoundCheck(): SoundCheck {
  let closed = false;
  let measured = false;
  let loudMs = 0;
  let release = () => {};

  const open = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
    if (closed) {
      stopTracks();
      return;
    }
    release = stopTracks;
    const context = new AudioContext();
    release = () => {
      stopTracks();
      void context.close().catch(() => undefined);
    };
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      // A context the browser keeps suspended reads as silence, which it is not.
      if (context.state !== "running") return;
      measured = true;
      analyser.getFloatTimeDomainData(samples);
      if (loudness(samples) > LOUD_RMS) loudMs += POLL_MS;
    }, POLL_MS);
    release = () => {
      clearInterval(timer);
      stopTracks();
      void context.close().catch(() => undefined);
    };
  };

  // Only a hint for the message: failing to measure never stops the listening.
  if (measurable()) void open().catch(() => release());

  return {
    result: () => (!measured ? "unknown" : loudMs >= SPEECH_LIKE_MS ? "sound" : "silent"),
    close: () => {
      closed = true;
      release();
      release = () => {};
    },
  };
}
