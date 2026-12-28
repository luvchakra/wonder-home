/**
 * Dictation read on the device (04-045), with the same promises as
 * `voice/dictation.ts`: words show while they are being said, Stop answers at
 * once, and an attempt that ends without words always says so.
 *
 * The model reads a whole stretch of speech at a time, so the stretch being
 * said is read again as it grows. A long message is cut at its pauses, which
 * keeps each reading short.
 */
import { downsample, LIVE_INPUT_RATE } from "../pcm";
import type { Dictation, DictationProblem } from "../dictation";
import { loudness } from "../sound-check";
import type { SpeechEngine } from "./engine";

/** Above room noise; the same bar `capture.ts` uses. */
const LOUD_RMS = 0.015;
/** Kept from before the first loud moment, so a soft first letter isn't lost. */
const LEAD_SAMPLES = LIVE_INPUT_RATE * 0.3;
/** Kept after the last loud moment. */
const TAIL_SAMPLES = LIVE_INPUT_RATE * 0.4;
/** Before this much, there is too little to make sense of and the model guesses. */
const FIRST_READ_SAMPLES = LIVE_INPUT_RATE;
/** Read again once this much more has been said. */
const STEP_SAMPLES = LIVE_INPUT_RATE * 0.5;
/** A pause this long may end a stretch that is already long enough. */
const PAUSE_SAMPLES = LIVE_INPUT_RATE * 0.6;
const LONG_STRETCH_SAMPLES = LIVE_INPUT_RATE * 8;
const LONGEST_STRETCH_SAMPLES = LIVE_INPUT_RATE * 20;
/** Said in all to count as speech: a click or a cough is shorter. */
const SPEECH_SAMPLES = LIVE_INPUT_RATE * 0.2;
const QUIET_AFTER_WORDS_SAMPLES = LIVE_INPUT_RATE * 4;
const NOTHING_HEARD_SAMPLES = LIVE_INPUT_RATE * 12;
const LONGEST_SAMPLES = LIVE_INPUT_RATE * 120;
/** Stop tapped on the last word: sound still on its way from the microphone is waited for, or its end is lost. */
const LAST_SOUND_MS = 300;
/** The model gives no score of its own; the same middling one a provider without one gets. */
const CONFIDENCE = 0.5;

export type Microphone = { close: () => void };
/** Opens the microphone and hands over 16 kHz samples as they come. */
export type OpenMicrophone = (onSamples: (samples: Float32Array) => void) => Promise<Microphone>;

type Stretch = { chunks: Float32Array[]; length: number; loud: number; lastLoudAt: number; closed: boolean; readTo: number; careful: boolean; text: string };

const emptyStretch = (): Stretch => ({ chunks: [], length: 0, loud: 0, lastLoudAt: 0, closed: false, readTo: 0, careful: false, text: "" });

function joined(chunks: Float32Array[], upTo: number): Float32Array {
  const all = new Float32Array(upTo);
  let at = 0;
  for (const chunk of chunks) {
    if (at >= upTo) break;
    all.set(chunk.subarray(0, upTo - at), at);
    at += chunk.length;
  }
  return all;
}

export function startDeviceDictation(input: {
  engine: SpeechEngine;
  /** Names worth getting right: the family's. */
  names?: readonly string[];
  openMicrophone?: OpenMicrophone;
  onReady: () => void;
  onWords: (soFar: string) => void;
  /** The microphone is closed and the last words are being read. */
  onSettling: () => void;
  onDone: (heard: { text: string; confidence: number }) => void;
  onProblem: (problem: DictationProblem) => void;
}): Dictation {
  const { engine, names = [], openMicrophone = openDeviceMicrophone } = input;
  const stretches: Stretch[] = [emptyStretch()];
  let microphone: Microphone | null = null;
  let listening = true;
  let over = false;
  let reading = false;
  /** Stop was tapped and the last sound is still arriving. */
  let stopping = false;
  let total = 0;
  let lastLoudAt = 0;

  const soFar = () => stretches.map((stretch) => stretch.text).filter(Boolean).join(" ");
  const spoke = (stretch: Stretch) => stretch.loud >= SPEECH_SAMPLES;
  /** Up to just past the last loud moment: silence after it changes nothing and costs time. */
  const wanted = (stretch: Stretch) => Math.min(stretch.length, stretch.lastLoudAt + TAIL_SAMPLES);

  const fail = (problem: DictationProblem) => {
    if (over) return;
    over = true;
    listening = false;
    microphone?.close();
    input.onProblem(problem);
  };

  /** Nothing more is coming just now: time for the careful reading, often done before Stop is even tapped. */
  const settled = (stretch: Stretch) => stretch.closed || !listening || stretch.length - stretch.lastLoudAt >= TAIL_SAMPLES;

  const readNext = () => {
    if (over || reading) return;
    const due = stretches.find((stretch) => {
      if (!spoke(stretch)) return false;
      const unread = wanted(stretch) - stretch.readTo;
      return settled(stretch) ? unread > 0 || !stretch.careful : !stopping && unread >= (stretch.readTo === 0 ? FIRST_READ_SAMPLES : STEP_SAMPLES);
    });
    if (!due) {
      if (listening) return;
      over = true;
      const text = soFar();
      if (text) input.onDone({ text, confidence: CONFIDENCE });
      else input.onProblem("no_words");
      return;
    }
    reading = true;
    const upTo = wanted(due);
    const careful = settled(due);
    engine.hear(joined(due.chunks, upTo), careful ? names : undefined).then(
      (text) => {
        reading = false;
        if (over) return;
        due.readTo = upTo;
        due.careful = careful;
        due.text = text;
        if (due.closed && careful) due.chunks = [];
        if (listening) input.onWords(soFar());
        readNext();
      },
      () => fail("failed"),
    );
  };

  const settle = () => {
    if (!listening) return;
    listening = false;
    microphone?.close();
    if (!stopping) input.onSettling();
    readNext();
  };

  const onSamples = (samples: Float32Array) => {
    if (!listening) return;
    const current = stretches[stretches.length - 1]!;
    current.chunks.push(samples);
    current.length += samples.length;
    total += samples.length;
    if (loudness(samples) > LOUD_RMS) {
      current.loud += samples.length;
      current.lastLoudAt = current.length;
      lastLoudAt = total;
    }

    if (current.loud === 0) {
      // Nothing said in this stretch yet: keep only the moment before it starts.
      while (current.length - current.chunks[0]!.length >= LEAD_SAMPLES) current.length -= current.chunks.shift()!.length;
    } else if (
      (current.length >= LONG_STRETCH_SAMPLES && current.length - current.lastLoudAt >= PAUSE_SAMPLES) ||
      current.length >= LONGEST_STRETCH_SAMPLES
    ) {
      current.closed = true;
      stretches.push(emptyStretch());
    }

    const spoken = stretches.some(spoke);
    if (total >= LONGEST_SAMPLES || total - lastLoudAt >= (spoken ? QUIET_AFTER_WORDS_SAMPLES : NOTHING_HEARD_SAMPLES)) settle();
    else readNext();
  };

  openMicrophone(onSamples).then(
    (opened) => {
      microphone = opened;
      if (over || !listening) opened.close();
      else input.onReady();
    },
    (thrown: unknown) => fail((thrown as Error | null)?.name === "NotAllowedError" ? "denied" : "failed"),
  );
  // Getting ready while the person is already talking; what they say waits for it.
  engine.load().catch(() => fail("failed"));

  return {
    stop: () => {
      // Stopped before the microphone opened: nothing could have been heard.
      const current = stretches[stretches.length - 1]!;
      if (!microphone) fail("failed");
      else if (settled(current) || current.loud === 0) settle();
      else if (!stopping) {
        stopping = true;
        input.onSettling();
        setTimeout(settle, LAST_SOUND_MS);
      }
    },
    cancel: () => {
      over = true;
      listening = false;
      microphone?.close();
    },
  };
}

async function openDeviceMicrophone(onSamples: (samples: Float32Array) => void): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext();
  // A ScriptProcessor for the reason `use-gemini-live.tsx` gives: no worklet file to load, and speech needs no more.
  const processor = context.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (event) => onSamples(downsample(event.inputBuffer.getChannelData(0).slice(), context.sampleRate));
  context.createMediaStreamSource(stream).connect(processor);
  // It runs only while connected onwards; its output stays silent.
  processor.connect(context.destination);
  await context.resume();
  return {
    close: () => {
      processor.onaudioprocess = null;
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => undefined);
    },
  };
}
