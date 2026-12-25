"use client";

import { rebrand } from "../../brand/identity";
import { useCallback, useEffect, useRef, useState } from "react";

import { restToSay, speakable, speechChunks, voiceQuality } from "../../conversation/speech";
import { captureUtterance, microphoneAvailable, playClip } from "../../voice/capture";
import { liveFailureKind, VoiceRouteError, type LiveFailureKind } from "../../voice/live-failure";
import { recognitionConstructor, type RecognitionLike } from "../../voice/recognition";

/**
 * A sustained, hands-free exchange: WonderHome listens, answers out loud,
 * and listens again — the "toggle it on and just talk" mode.
 *
 * There are two ways to do that, and this hook runs whichever the
 * household has actually configured:
 *
 *   - **The browser's own** Web Speech APIs. Free, needs nothing set up,
 *     and genuinely limited: continuous recognition is poor to absent in
 *     Safari, and a "male voice" is a best-effort pick from whatever the
 *     device exposes, since many platforms do not label voices by gender
 *     at all.
 *   - **The household's speech provider** (Google Cloud Speech today),
 *     reached through our own server so the key never touches the page.
 *     Better recognition, a voice the household actually chose, and the
 *     same behaviour in every browser.
 *
 * One turn at a time either way, never overlapping: the microphone is off
 * whenever WonderHome is thinking or speaking, so it never hears its own
 * reply. `onUtterance` does the real work — sending what was heard through
 * the same governed endpoint typing uses — and must resolve with what to
 * say back rather than throw; this hook only owns the listen/think/speak
 * cycle around it.
 */

export type LiveVoiceState = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "denied" | "unsupported";

/** How long "getting ready" may last before it is taken as ready, for a browser that never says it started hearing. */
const READY_FALLBACK_MS = 2500;

/**
 * How long to wait before listening again after the recogniser gave up on
 * its own (silence, a dropped network, a phone that put the page in the
 * background with a floating HomeTalk window over another app). Long enough
 * that a recogniser refusing over and over is not a hot loop, short enough
 * that nobody notices a gap.
 */
const RELISTEN_DELAY_MS = 400;

const MALE_NAME = /\b(male|david|daniel|alex|fred|george|mark|james|oliver|arthur|guy|ryan|rishi|aaron)\b/i;
const FEMALE_NAME = /\b(female|samantha|victoria|zira|susan|karen|moira|tessa|fiona|kate|amelia|salli|joanna|veena)\b/i;

/**
 * Best-effort only, and only for the browser's own voices — a household
 * using a real provider picks a named voice instead of hoping. Exported
 * for its own test.
 */
export function pickVoice<V extends { name: string; lang: string }>(voices: readonly V[], lang: string): V | null {
  if (voices.length === 0) return null;
  const prefix = lang.slice(0, 2).toLowerCase();
  const sameLanguage = voices.filter((voice) => voice.lang.toLowerCase().startsWith(prefix));
  // A voice from the reader's own region (en-IN) before one from another (en-GB).
  const sameRegion = sameLanguage.filter((voice) => voice.lang.toLowerCase().replace("_", "-") === lang.toLowerCase());
  const candidates = sameRegion.length > 0 ? sameRegion : sameLanguage.length > 0 ? sameLanguage : voices;
  // The most natural-sounding voices first (a "Natural" or "Google" voice
  // over a robotic system fallback), and only then the gender preference.
  const best = Math.max(...candidates.map((voice) => voiceQuality(voice)));
  const pool = candidates.filter((voice) => voiceQuality(voice) === best);
  return pool.find((voice) => MALE_NAME.test(voice.name)) ?? pool.find((voice) => !FEMALE_NAME.test(voice.name)) ?? pool[0] ?? null;
}

/**
 * One spoken reply in two parts (14-057): the opening sentence, said while
 * the rest is being written, then whatever the settled reply adds to it.
 * `over` says the turn was paused or stopped, after which nothing starts.
 */
export function earlySpeech(speak: (text: string) => Promise<void>, over: () => boolean): { sayNow: (opening: string) => void; finish: (reply: string) => Promise<void> } {
  let said: string | null = null;
  let saying: Promise<void> = Promise.resolve();
  return {
    sayNow(opening) {
      if (said !== null || over()) return;
      said = opening;
      saying = speak(opening);
      // Reported by `finish`, which every turn reaches.
      saying.catch(() => undefined);
    },
    async finish(reply) {
      await saying;
      const rest = restToSay(reply, said);
      if (rest && !over()) await speak(rest);
    },
  };
}

export function useLiveVoice(input: {
  lang?: string;
  /**
   * The household whose configured provider should do the speaking and
   * listening. Null keeps everything in the browser, which is what a
   * household that has configured nothing gets.
   */
  server?: { householdId: string } | null;
  /**
   * What was heard, and how sure the recogniser was; resolves with the whole
   * of what to say back. `sayNow` starts saying its opening sentence while
   * the rest is still being written; the hook never says that part twice.
   */
  onUtterance: (transcript: string, confidence: number, sayNow: (opening: string) => void) => Promise<string>;
  /** A fatal problem (denied microphone, unsupported browser, a refusal from the voice route) — never thrown. */
  onError?: (message: string, kind: LiveFailureKind) => void;
}): {
  state: LiveVoiceState;
  active: boolean;
  /** On, but not listening — the session is still open and still gets its recap. */
  paused: boolean;
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
} {
  const { lang = "en-IN", server = null, onUtterance, onError } = input;
  const [state, setState] = useState<LiveVoiceState>("idle");
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const activeRef = useRef(false);
  /**
   * Paused is not stopped. `activeRef` stays true so the assistant keeps
   * the session — and the message the recap will be measured from — while
   * both loops below simply stop taking turns.
   */
  const pausedRef = useRef(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  /**
   * Whether this session has heard its first listen start. Until it has,
   * the state is "connecting" — the browser can take a moment (longer the
   * first time it asks for the microphone) — so nobody speaks to a
   * microphone that is not yet open. Later listens are "listening" at once.
   */
  const readyRef = useRef(false);
  /** A listen scheduled after the recogniser gave up, so pause and stop can take it back. */
  const relistenRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const onUtteranceRef = useRef(onUtterance);
  onUtteranceRef.current = onUtterance;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const householdId = server?.householdId ?? null;

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const load = () => {
      voicesRef.current = window.speechSynthesis.getVoices();
    };
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);

  const halt = useCallback((next: LiveVoiceState, message?: string, kind?: LiveFailureKind) => {
    activeRef.current = false;
    pausedRef.current = false;
    setActive(false);
    setPaused(false);
    setState(next);
    if (message) onErrorRef.current?.(message, kind ?? (next === "denied" ? "denied" : next === "unsupported" ? "unsupported" : "failed"));
  }, []);

  /** The browser's own voice, used when no provider is configured. */
  const speakHere = useCallback(
    (text: string) =>
      new Promise<void>((resolve) => {
        if (typeof window === "undefined" || !("speechSynthesis" in window) || !speakable(text)) {
          resolve();
          return;
        }
        // Said as a person would say it: no arrows, symbols or link addresses read out.
        const utterance = new SpeechSynthesisUtterance(rebrand(speakable(text)));
        const voice = pickVoice(voicesRef.current, lang);
        if (voice) utterance.voice = voice;
        utterance.lang = lang;
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();
        setState("speaking");
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
      }),
    [lang],
  );

  /**
   * The provider's loop, which is a plain sequence because it can be:
   * record, transcribe, answer, play, again. The browser recogniser below
   * cannot be written this way — it hands control back through callbacks —
   * which is most of why the two are separate.
   */
  const runWithProvider = useCallback(async () => {
    if (!householdId) return;
    // This run's own signal: a pause ends it for good, and resuming starts another.
    const signal = abortRef.current?.signal;
    const over = () => !activeRef.current || signal?.aborted === true;

    const synthesise = async (text: string): Promise<{ audio: string; mimeType: string } | "off"> => {
      const response = await fetch(`/api/v1/households/${householdId}/voice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ speak: text }),
      });
      const payload = await response.json();
      // Spoken replies being switched off is a setting, not a failure: the
      // conversation carries on in text and listens again.
      if (!response.ok) {
        if (response.status === 400) return "off";
        throw new VoiceRouteError(payload?.error?.message ?? "That reply could not be spoken.", response.status);
      }
      return { audio: payload.audio, mimeType: payload.mimeType };
    };

    // The first sentence is made and played on its own while the rest is
    // still being made, so the reply starts as soon as one sentence is ready
    // rather than when all of it is (owner's ask: voice was too slow).
    const speak = async (text: string): Promise<void> => {
      const pieces = speechChunks(speakable(text)).map((piece) => synthesise(piece));
      // A piece that fails after the first is dropped quietly: what was heard stands.
      pieces.slice(1).forEach((piece) => piece.catch(() => undefined));
      for (const [index, piece] of pieces.entries()) {
        let clip: Awaited<ReturnType<typeof synthesise>>;
        try {
          clip = await piece;
        } catch (thrown) {
          if (index === 0) throw thrown;
          return;
        }
        if (clip === "off" || over()) return;
        await playClip({ base64: clip.audio, mimeType: clip.mimeType }, signal);
      }
    };

    while (activeRef.current && !pausedRef.current) {
      setState(readyRef.current ? "listening" : "connecting");
      const heard = await captureUtterance({
        signal,
        onReady: () => {
          readyRef.current = true;
          if (activeRef.current && !pausedRef.current) setState("listening");
        },
      });
      if (over()) break;
      // Nothing was said. Listen again rather than send silence to a
      // provider that would charge for it.
      if (!heard) continue;

      setState("thinking");
      const response = await fetch(`/api/v1/households/${householdId}/voice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio: heard.clip.base64, mimeType: heard.clip.mimeType }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new VoiceRouteError(payload?.error?.message ?? "That could not be heard.", response.status);
      if (over()) break;

      const transcript = String(payload.transcript ?? "").trim();
      if (!transcript) continue;

      let reply = "";
      const early = earlySpeech(speak, over);
      try {
        reply = await onUtteranceRef.current(transcript, Number(payload.confidence) || 0.5, early.sayNow);
      } catch {
        reply = "";
      }
      if (over()) break;
      await early.finish(reply);
    }
  }, [householdId]);

  /** The browser's own recogniser, one utterance at a time. */
  const listenHere = useCallback(() => {
    if (!activeRef.current || pausedRef.current) return;
    const Recognition = recognitionConstructor();
    if (!Recognition) {
      halt("unsupported", "This browser cannot listen continuously, so live conversation is not available.");
      return;
    }

    const recognition = new Recognition();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const best = event.results[0]?.[0];
      if (best?.transcript?.trim()) {
        void handle(best.transcript.trim(), Number.isFinite(best.confidence) ? best.confidence : 0.5);
      } else if (activeRef.current && !pausedRef.current) {
        listenHere();
      }
    };
    recognition.onerror = (event) => {
      recognitionRef.current = null;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        halt("denied", "Microphone access was refused, so live conversation stopped.");
        return;
      }
      // Silence ("no-speech") and our own abort() are ordinary pauses in a
      // hands-free conversation, not failures — just listen again, after a
      // breath, so a recogniser that keeps refusing (a page sent to the
      // background behind the floating window) never spins.
      if (activeRef.current && !pausedRef.current) {
        if (relistenRef.current) clearTimeout(relistenRef.current);
        relistenRef.current = setTimeout(() => {
          relistenRef.current = null;
          if (activeRef.current && !pausedRef.current && !recognitionRef.current) listenHere();
        }, RELISTEN_DELAY_MS);
      } else if (!activeRef.current) setState("idle");
    };
    recognition.onend = () => {
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    const ready = () => {
      readyRef.current = true;
      if (activeRef.current && !pausedRef.current && recognitionRef.current === recognition) setState("listening");
    };
    if (readyRef.current) {
      setState("listening");
    } else {
      setState("connecting");
      recognition.onstart = ready;
      setTimeout(() => {
        if (!readyRef.current) ready();
      }, READY_FALLBACK_MS);
    }
    try {
      recognition.start();
    } catch {
      if (activeRef.current) listenHere();
    }

    async function handle(transcript: string, confidence: number): Promise<void> {
      setState("thinking");
      let reply = "";
      // Paused at any point in the turn: nothing more of this reply is said, even once resumed.
      let cut = false;
      const over = () => (cut ||= !activeRef.current || pausedRef.current);
      const early = earlySpeech(async (text) => {
        await speakHere(text);
        // Heard the opening, still waiting for the rest.
        if (!over()) setState("thinking");
      }, over);
      try {
        reply = await onUtteranceRef.current(transcript, confidence, early.sayNow);
      } catch {
        reply = "";
      }
      if (!activeRef.current) return;
      await early.finish(reply);
      if (activeRef.current && !pausedRef.current) listenHere();
      else if (!activeRef.current) setState("idle");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, speakHere, halt]);

  /** Runs the provider loop until it is paused, stopped or fails. */
  const launchProvider = useCallback(() => {
      abortRef.current = new AbortController();

      void runWithProvider()
        .catch((thrown: unknown) => {
          const message = thrown instanceof Error ? thrown.message : "Live conversation stopped.";
          // A refused microphone reads as a permission problem however the
          // browser words it, and is worth naming as one; a refusal from the
          // voice route is the home's voice setup. Either way the person is
          // told (the caller shows it), never left with a button that did nothing.
          const kind = liveFailureKind(thrown);
          halt(kind === "denied" ? "denied" : kind === "unsupported" ? "unsupported" : "idle", message, kind);
        })
        .then(() => {
          if (!activeRef.current) setState((current) => (current === "denied" || current === "unsupported" ? current : "idle"));
        });
  }, [halt, runWithProvider]);

  const start = useCallback(() => {
    if (typeof window === "undefined") return;
    pausedRef.current = false;
    readyRef.current = false;
    setPaused(false);

    if (householdId) {
      if (!microphoneAvailable()) {
        halt("unsupported", "This browser cannot record audio, so live conversation is not available.");
        return;
      }

      activeRef.current = true;
      setActive(true);
      launchProvider();
      return;
    }

    if (!recognitionConstructor() || !("speechSynthesis" in window)) {
      // Said, not just set: a tap that changes nothing on screen reads as a broken button.
      halt("unsupported", "This browser cannot listen continuously, so live conversation is not available.");
      return;
    }
    activeRef.current = true;
    setActive(true);
    listenHere();
  }, [householdId, halt, launchProvider, listenHere]);

  /**
   * Stops taking turns without ending the session.
   *
   * The microphone closes and anything mid-sentence is cut off, because
   * "pause" has to actually stop listening to mean anything — but the
   * session stays open, so resuming continues the same conversation and
   * the recap at the end still covers all of it.
   */
  const pause = useCallback(() => {
    if (!activeRef.current) return;
    pausedRef.current = true;
    setPaused(true);
    if (relistenRef.current) clearTimeout(relistenRef.current);
    relistenRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    recognitionRef.current?.abort();
    recognitionRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setState("idle");
  }, []);

  const resume = useCallback(() => {
    if (!activeRef.current || !pausedRef.current) return;
    pausedRef.current = false;
    setPaused(false);
    if (householdId) launchProvider();
    else listenHere();
  }, [householdId, launchProvider, listenHere]);

  const stop = useCallback(() => {
    activeRef.current = false;
    pausedRef.current = false;
    setActive(false);
    setPaused(false);
    if (relistenRef.current) clearTimeout(relistenRef.current);
    relistenRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    recognitionRef.current?.abort();
    recognitionRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setState("idle");
  }, []);

  // Back from another app (the floating HomeTalk window, story 04-020): a
  // browser that let the recogniser lapse while the page was hidden is asked
  // to listen again the moment the page is seen, if the conversation is
  // still on and nothing else is in flight.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (householdId || !activeRef.current || pausedRef.current || recognitionRef.current || relistenRef.current) return;
      if (!("speechSynthesis" in window) || window.speechSynthesis.speaking) return;
      listenHere();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [householdId, listenHere]);

  useEffect(
    () => () => {
      activeRef.current = false;
      if (relistenRef.current) clearTimeout(relistenRef.current);
      abortRef.current?.abort();
      recognitionRef.current?.abort();
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    },
    [],
  );

  return { state, active, paused, start, pause, resume, stop };
}
