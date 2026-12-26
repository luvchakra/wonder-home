"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { captureUtterance, microphoneAvailable } from "../../voice/capture";
import { startDictation, type Dictation } from "../../voice/dictation";
import { liveFailureKind, VoiceRouteError, type LiveFailureKind } from "../../voice/live-failure";
import { listensWithoutWords, recognitionConstructor } from "../../voice/recognition";
import { startSoundCheck, type SoundCheck } from "../../voice/sound-check";

/**
 * Speaking instead of typing — and nothing more than that.
 *
 * This is deliberately not `useLiveVoice`. Tapping the microphone means
 * "put what I say in the box so I can check it", which ends at a transcript
 * the person can edit and send. A hands-free conversation is a different
 * act with a different control, and the two never turn into each other:
 * that is what made the old single-microphone design confusing, because
 * one tap could not tell the two intents apart.
 *
 * Two ways to hear. With a speech provider configured the audio goes through
 * our own server once the person has finished (better recognition, every
 * browser, the household's own language and phrase hints), so `words` stays
 * empty until then; without one the browser's `SpeechRecognition` does it for
 * free, a word at a time (`voice/dictation.ts`). Every attempt that ends
 * without words says why: `onError` is never skipped. `available` says
 * whether either is possible, so the caller never offers a microphone that
 * cannot listen.
 */

export type SpeechToTextState = "idle" | "listening" | "transcribing" | "denied" | "unsupported";

/** Why an attempt gave no words, for the caller to put in the viewer's language. */
export type SpeechProblem = LiveFailureKind | "no_words" | "no_service";

export function useSpeechToText(input: {
  lang?: string;
  /** The household whose configured provider should transcribe, if it has one. */
  server?: { householdId: string } | null;
  /** What was heard, once. The caller decides what to do with it — here, fills the field. */
  onTranscript: (transcript: string, confidence: number) => void;
  /** A better reading of words `onTranscript` already gave: use it only where `previous` still stands untouched. */
  onRevised?: (transcript: string, confidence: number, previous: string) => void;
  /** A problem worth telling somebody about. Cancelling is not one. */
  onError?: (problem: SpeechProblem) => void;
}): {
  state: SpeechToTextState;
  /** What has been heard so far, while it is being said. */
  words: string;
  /** The microphone is open. Until then, what is said is lost. */
  ready: boolean;
  available: boolean;
  start: () => void;
  /** Stop listening and transcribe what was said so far. */
  stop: () => void;
  /** Drop the whole attempt — nothing is transcribed and nothing is sent. */
  cancel: () => void;
} {
  const { lang = "en-IN", server = null, onTranscript, onRevised, onError } = input;
  const [state, setState] = useState<SpeechToTextState>("idle");
  const [available, setAvailable] = useState(true);
  const [words, setWords] = useState("");
  const [ready, setReady] = useState(false);
  const dictationRef = useRef<Dictation | null>(null);
  const soundRef = useRef<SoundCheck | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onRevisedRef = useRef(onRevised);
  onRevisedRef.current = onRevised;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const householdId = server?.householdId ?? null;

  useEffect(() => {
    // Whether anything here can work at all, decided once on the client so
    // the button is never rendered live on a browser that cannot listen.
    // Firefox keeps it: its own voice setup makes people expect one, so the
    // tap says to use Chrome instead of the button quietly missing.
    setAvailable(householdId ? microphoneAvailable() : recognitionConstructor() !== null || listensWithoutWords(window.navigator.userAgent));
  }, [householdId]);

  const finish = useCallback((transcript: string, confidence: number) => {
    setState("idle");
    const text = transcript.trim();
    if (text) onTranscriptRef.current(text, confidence);
    else onErrorRef.current?.("no_words");
  }, []);

  const startWithProvider = useCallback(async () => {
    cancelledRef.current = false;
    abortRef.current = new AbortController();
    setWords("");
    setReady(false);
    setState("listening");

    try {
      const heard = await captureUtterance({ signal: abortRef.current.signal, onReady: () => setReady(true) });
      if (cancelledRef.current) {
        setState("idle");
        return;
      }
      // Silence costs nothing to transcribe, but the person is told: a quiet
      // or wrong microphone looks exactly like this.
      if (!heard) {
        finish("", 0);
        return;
      }

      setState("transcribing");
      const response = await fetch(`/api/v1/households/${householdId}/voice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio: heard.clip.base64, mimeType: heard.clip.mimeType }),
      });
      const payload = await response.json().catch(() => null);
      if (cancelledRef.current) {
        setState("idle");
        return;
      }
      if (!response.ok) throw new VoiceRouteError(payload?.error?.message ?? "That could not be transcribed.", response.status);

      finish(String(payload?.transcript ?? ""), Number(payload?.confidence) || 0.5);
    } catch (thrown) {
      if (cancelledRef.current) {
        setState("idle");
        return;
      }
      const kind = liveFailureKind(thrown);
      setState(kind === "denied" ? "denied" : "idle");
      onErrorRef.current?.(kind);
    }
  }, [householdId, finish]);

  const startInBrowser = useCallback(() => {
    const Recognition = recognitionConstructor();
    if (!Recognition) {
      setState("unsupported");
      onErrorRef.current?.("unsupported");
      return;
    }

    // One attempt at a time: a new one takes back the last one's late polish.
    dictationRef.current?.cancel();
    soundRef.current?.close();
    soundRef.current = null;
    setWords("");
    setReady(false);
    setState("listening");
    let given = "";
    dictationRef.current = startDictation({
      Recognition,
      lang,
      onReady: () => {
        setReady(true);
        soundRef.current = startSoundCheck();
      },
      onWords: (soFar) => {
        // Words are coming: there is nothing left to find out.
        soundRef.current?.close();
        setWords(soFar);
      },
      onSettling: () => setState("transcribing"),
      onDone: (heard) => {
        given = heard.text;
        soundRef.current?.close();
        finish(heard.text, heard.confidence);
      },
      onRevised: (heard) => {
        onRevisedRef.current?.(heard.text, heard.confidence, given);
        given = heard.text;
      },
      onProblem: (problem) => {
        const sound = soundRef.current?.result();
        soundRef.current?.close();
        setState(problem === "denied" ? "denied" : "idle");
        // Sound came in and no words came back: the browser's doing, not the microphone's.
        onErrorRef.current?.(problem === "no_words" && sound === "sound" ? "no_service" : problem);
      },
    });
  }, [lang, finish]);

  const start = useCallback(() => {
    if (householdId) void startWithProvider();
    else startInBrowser();
  }, [householdId, startWithProvider, startInBrowser]);

  const stop = useCallback(() => {
    // Ends the recording; whatever was said still gets transcribed, which
    // is the difference between this and `cancel`.
    abortRef.current?.abort();
    dictationRef.current?.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    dictationRef.current?.cancel();
    dictationRef.current = null;
    soundRef.current?.close();
    setState("idle");
  }, []);

  useEffect(
    () => () => {
      cancelledRef.current = true;
      abortRef.current?.abort();
      dictationRef.current?.cancel();
      soundRef.current?.close();
    },
    [],
  );

  return { state, words, ready, available, start, stop, cancel };
}
