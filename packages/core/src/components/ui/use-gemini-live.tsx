"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { appPath } from "../../navigation/app-path";
import { base64ToBytes, bytesToBase64, downsample, floatToPcm16, LIVE_INPUT_RATE, LIVE_OUTPUT_RATE, pcm16ToFloat } from "../../voice/pcm";
import { LIVE_TRANSCRIBE_MAX_BYTES, LiveTranscript, readLiveMessage, type LiveToolCall } from "../../voicelink/live-messages";
import { liveFailureKind, type LiveFailureKind } from "../../voice/live-failure";

/**
 * Live conversation through Gemini Live (voice integration phase 3): the
 * same on/pause/off control as `useLiveVoice`, with Google's real-time voice
 * doing the listening and speaking.
 *
 * Gemini is a voice here and nothing more. The page asks WonderHome for a
 * short-lived token locked to WonderHome's instructions and tools, opens the
 * Live session with it, streams the microphone, and plays what comes back.
 * Every tool call Gemini makes is relayed to WonderHome's own tool route —
 * the member's session, HomeTalk's gates, HomeTalk's executors — and
 * whatever that decides is what Gemini is handed to say. The page never
 * decides anything and holds no key.
 *
 * Talking over a reply stops it (Gemini's own interruption signal); a tool
 * call Gemini cancels because of that is left alone on the server, so a
 * change WonderHome already made stays made. Nothing is recorded: audio
 * goes to Google and is played, never stored.
 */

export type GeminiLiveState = "idle" | "connecting" | "listening" | "thinking" | "speaking";

type LiveSession = {
  sendRealtimeInput: (input: { audio: { data: string; mimeType: string } } | { text: string }) => void;
  sendToolResponse: (input: { functionResponses: { id: string; name: string; response: Record<string, unknown> }[] }) => void;
  close: () => void;
};

/** How long opening the Live socket may take before the attempt is abandoned. */
const LIVE_CONNECT_TIMEOUT_MS = 15_000;

const FAILED_TOOL = { success: false, status: "failed", userMessage: "I couldn't do that right now. Nothing was changed." };

/**
 * Google's own reason when it closes the socket ("1008 · API key not valid"),
 * added to the message: on 2026-10-26 every session closed right after its
 * token was minted, and the page said only that it "could not connect", so
 * nobody could tell why. A normal close (1000) with no reason adds nothing.
 */
export function withReason(message: string, event: unknown): string {
  const close = event as { code?: unknown; reason?: unknown; message?: unknown } | null;
  const code = typeof close?.code === "number" && close.code !== 1000 ? String(close.code) : "";
  const said = typeof close?.reason === "string" ? close.reason : typeof close?.message === "string" ? close.message : "";
  const reason = said.replace(/\s+/g, " ").trim().slice(0, 160);
  const detail = [code, reason].filter(Boolean).join(" · ");
  if (detail) console.warn("gemini live closed", { code, reason });
  return detail ? `${message} (Gemini: ${detail})` : message;
}

export function useGeminiLive(input: {
  householdId: string;
  /** What was said on each side, once per utterance, for the on-screen record. */
  onTranscript?: (entry: { role: "member" | "assistant"; text: string; id: string }) => void;
  /**
   * The person's line, written down again from the turn's own audio by
   * `/voice/gemini/transcribe` (the Live API's side transcriber misspells):
   * the page replaces the line with this id. Never sent when nothing better came back.
   */
  onTranscriptRevised?: (entry: { id: string; text: string }) => void;
  /**
   * A problem worth telling the person (no microphone, no session, the session ended) — never thrown.
   * `kind` is set when the browser itself stopped the start (no microphone, a refused one, no
   * recording at all), so the page says it in the person's language, exactly as for
   * WonderHome's own loop (`voice/live-failure.ts`); Gemini's own messages come without one.
   */
  onError?: (message: string, kind?: LiveFailureKind) => void;
  /** A tool answer that opens a screen ("take me to the grocery list"): the app follows it. */
  onNavigate?: (href: string) => void;
  /** A tool call changed something and opened no screen: the page shows the change (the owner, 2026-10-20). */
  onChanged?: () => void;
}): {
  state: GeminiLiveState;
  active: boolean;
  paused: boolean;
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  /** Gemini's voice as a stream, for the floating window to play (story 04-024); null with no session. */
  voiceStream: () => MediaStream | null;
  /** The voice back to the speaker, as before the floating window took it. */
  releaseVoice: () => void;
} {
  const { householdId, onTranscript, onTranscriptRevised, onError, onNavigate, onChanged } = input;
  const [state, setState] = useState<GeminiLiveState>("idle");
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);

  const callbacks = useRef({ onTranscript, onTranscriptRevised, onError, onNavigate, onChanged });
  callbacks.current = { onTranscript, onTranscriptRevised, onError, onNavigate, onChanged };
  /** The microphone audio sent since the person's last line, kept so that line can be written down properly. */
  const turnAudioRef = useRef<{ chunks: Uint8Array[]; bytes: number }>({ chunks: [], bytes: 0 });

  const sessionRef = useRef<LiveSession | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputContextRef = useRef<AudioContext | null>(null);
  const outputContextRef = useRef<AudioContext | null>(null);
  /**
   * Everything Gemini says passes through this one node (story 04-024). It
   * plays to the speaker; while the floating video is ready it plays into a
   * stream that video carries instead, so the browser sees media that is
   * really playing sound — the one kind it floats on its own when the person
   * leaves the app. Never both at once: the voice is heard once.
   */
  const voiceBusRef = useRef<GainNode | null>(null);
  const voiceOutRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const playingRef = useRef(new Set<AudioBufferSourceNode>());
  const playAtRef = useRef(0);
  const sendingRef = useRef(false);
  /** Set by stop(), so a close we asked for is not reported as a failure. */
  const closingRef = useRef(false);
  const pendingToolsRef = useRef(0);
  const transcriptRef = useRef<LiveTranscript | null>(null);
  /** The safety answer a tool call already gave Gemini to say, so it is not said twice. */
  const safetySaidRef = useRef<string | null>(null);
  /** Which start() is current. Teardown moves it on, so a slower, older attempt that settles later is closed, not adopted. */
  const attemptRef = useRef(0);

  const settle = useCallback(() => {
    if (pendingToolsRef.current > 0) setState("thinking");
    else if (playingRef.current.size > 0) setState("speaking");
    else setState("listening");
  }, []);

  const silence = useCallback(() => {
    for (const source of playingRef.current) {
      try {
        source.stop();
      } catch {
        // Already finished.
      }
    }
    playingRef.current.clear();
    playAtRef.current = 0;
  }, []);

  const teardown = useCallback(() => {
    attemptRef.current += 1;
    sendingRef.current = false;
    silence();
    transcriptRef.current?.finish();
    transcriptRef.current = null;
    try {
      sessionRef.current?.close();
    } catch {
      // Already closed.
    }
    sessionRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void inputContextRef.current?.close().catch(() => undefined);
    void outputContextRef.current?.close().catch(() => undefined);
    inputContextRef.current = null;
    outputContextRef.current = null;
    voiceBusRef.current = null;
    voiceOutRef.current = null;
    pendingToolsRef.current = 0;
    setActive(false);
    setPaused(false);
    setState("idle");
  }, [silence]);

  const play = useCallback(
    (base64: string) => {
      const context = outputContextRef.current;
      if (!context) return;
      const samples = pcm16ToFloat(base64ToBytes(base64));
      if (samples.length === 0) return;
      const buffer = context.createBuffer(1, samples.length, LIVE_OUTPUT_RATE);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(voiceBusRef.current ?? context.destination);
      const at = Math.max(context.currentTime, playAtRef.current);
      source.start(at);
      playAtRef.current = at + buffer.duration;
      playingRef.current.add(source);
      source.onended = () => {
        playingRef.current.delete(source);
        if (sessionRef.current) settle();
      };
      setState("speaking");
    },
    [settle],
  );

  const answerTools = useCallback(
    async (calls: LiveToolCall[], sessionId: string) => {
      pendingToolsRef.current += calls.length;
      setState("thinking");
      const functionResponses = await Promise.all(
        calls.map(async (call) => {
          let response: Record<string, unknown> = FAILED_TOOL;
          try {
            const reply = await fetch(`/api/v1/households/${householdId}/voice/gemini/tool`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ sessionId, callId: call.id, name: call.name, args: call.args }),
            });
            const payload = await reply.json().catch(() => null);
            if (reply.ok && payload && typeof payload.userMessage === "string") {
              // Where to go is the app's business, not the model's: it is followed here and not passed on.
              const { navigate, safety, ...rest } = payload as Record<string, unknown>;
              response = rest;
              if (safety === true) safetySaidRef.current = payload.userMessage;
              const href = appPath(navigate);
              // Navigating refreshes too (live-talk.tsx), so a change is never shown stale.
              if (href) callbacks.current.onNavigate?.(href);
              else if (rest.status === "completed") callbacks.current.onChanged?.();
            }
            else if (payload?.error?.message) response = { ...FAILED_TOOL, userMessage: `${payload.error.message} Nothing was changed.` };
          } catch {
            // The failure answer above: Gemini says nothing changed, never "done".
          }
          return { id: call.id, name: call.name, response };
        }),
      );
      pendingToolsRef.current = Math.max(0, pendingToolsRef.current - calls.length);
      try {
        sessionRef.current?.sendToolResponse({ functionResponses });
      } catch {
        // The session closed while WonderHome was answering; onclose says so.
      }
      if (sessionRef.current) settle();
    },
    [householdId, settle],
  );

  /** Keeps the last minute of what the microphone sent, for the person's next line. */
  const keepTurnAudio = useCallback((pcm: Uint8Array) => {
    const turn = turnAudioRef.current;
    turn.chunks.push(pcm);
    turn.bytes += pcm.byteLength;
    while (turn.bytes > LIVE_TRANSCRIBE_MAX_BYTES && turn.chunks.length > 1) turn.bytes -= turn.chunks.shift()!.byteLength;
  }, []);

  /**
   * The person's line, written down again from the audio of their turn.
   * Gemini's own line stays on screen until this answers, and stays for good
   * when it fails, finds no words or finds the same words.
   */
  const reviseLine = useCallback(
    async (id: string, heard: string) => {
      const turn = turnAudioRef.current;
      turnAudioRef.current = { chunks: [], bytes: 0 };
      if (turn.bytes === 0) return;
      const audio = new Uint8Array(turn.bytes);
      let offset = 0;
      for (const chunk of turn.chunks) {
        audio.set(chunk, offset);
        offset += chunk.byteLength;
      }
      try {
        const response = await fetch(`/api/v1/households/${householdId}/voice/gemini/transcribe`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ audio: bytesToBase64(audio), heard: heard.slice(0, 2000) }),
        });
        if (!response.ok) return;
        const payload = (await response.json().catch(() => null)) as { transcript?: string | null; safety?: { text: string; speech: string } } | null;
        // Someone may be in danger (04-037): the helplines go on screen whatever Gemini said, and it is told to say
        // them, unless its own tool call already brought it the same words.
        const safety = payload?.safety;
        if (safety) {
          callbacks.current.onTranscript?.({ role: "assistant", text: safety.text, id: `${id}-safety` });
          if (safetySaidRef.current !== safety.speech) {
            silence();
            sessionRef.current?.sendRealtimeInput({ text: `Say this to the person now, kindly and completely, word for word: ${safety.speech}` });
          }
          safetySaidRef.current = null;
        }
        const text = payload?.transcript?.trim();
        if (text && text !== heard) callbacks.current.onTranscriptRevised?.({ id, text });
      } catch {
        // Gemini's line stands.
      }
    },
    [householdId, silence],
  );

  const start = useCallback(async () => {
    if (sessionRef.current || state === "connecting") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
      callbacks.current.onError?.("This browser cannot hold a live conversation. You can still type or use the microphone.", "unsupported");
      return;
    }
    closingRef.current = false;
    const attempt = ++attemptRef.current;
    const stale = () => attempt !== attemptRef.current;
    setActive(true);
    setPaused(false);
    setState("connecting");

    try {
      // The microphone first: asking for a token nobody can use is waste.
      // A microphone the browser can't open is the browser's answer, not Gemini's:
      // sorted into the kinds the composer words for itself (no raw
      // "Requested device not found"; owner, 2026-11-20 "talk button not working").
      const stream = await navigator.mediaDevices
        .getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((thrown: unknown) => {
          throw new MicrophoneError(thrown);
        });
      if (stale()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      const opened = await fetch(`/api/v1/households/${householdId}/voice/gemini/session`, { method: "POST" });
      const minted = await opened.json().catch(() => null);
      if (!opened.ok || !minted?.token) throw new Error(minted?.error?.message ?? "Gemini voice could not start just now.");
      if (stale()) return;

      const inputContext = new AudioContext();
      const outputContext = new AudioContext({ sampleRate: LIVE_OUTPUT_RATE });
      inputContextRef.current = inputContext;
      outputContextRef.current = outputContext;
      const voiceBus = outputContext.createGain();
      voiceBus.connect(outputContext.destination);
      voiceBusRef.current = voiceBus;
      voiceOutRef.current = null;
      let lines = 0;
      turnAudioRef.current = { chunks: [], bytes: 0 };
      transcriptRef.current = new LiveTranscript((entry) => {
        const id = `live-${attempt}-${(lines += 1)}`;
        callbacks.current.onTranscript?.({ ...entry, id });
        if (entry.role === "member") void reviseLine(id, entry.text);
      });

      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey: minted.token as string, httpOptions: { apiVersion: "v1alpha" } });
      const sessionId = minted.sessionId as string;
      // A socket that fails before it opens may never settle the connect
      // call, so this attempt ends on the first error, close or timeout —
      // whichever comes first — and a connect that settles afterwards is
      // closed rather than adopted. Never a composer left "thinking".
      let ended = false;
      // Google's reason goes back to the server too: a key out of credits is something an Admin must hear of.
      const report = (event: unknown) => {
        const close = event as { code?: unknown; reason?: unknown; message?: unknown } | null;
        const reason = typeof close?.reason === "string" ? close.reason : typeof close?.message === "string" ? close.message : "";
        if (!reason) return;
        void fetch(`/api/v1/households/${householdId}/voice/gemini/closed`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: typeof close?.code === "number" ? close.code : null, reason: reason.slice(0, 500) }),
        }).catch(() => undefined);
      };
      const fail = (message: string) => {
        if (ended) return;
        ended = true;
        if (!closingRef.current) callbacks.current.onError?.(message);
        closingRef.current = true;
        teardown();
      };
      const connecting = ai.live.connect({
        model: minted.model as string,
        // Everything is locked into the token on the server. The voice is
        // repeated here, the same value, so a session keeps one voice even
        // where a model ignores the token's speech settings.
        config: typeof minted.voice === "string" ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: minted.voice } } } } : {},
        callbacks: {
          onmessage: (message: unknown) => {
            const reading = readLiveMessage(message);
            transcriptRef.current?.read(reading);
            if (reading.interrupted) {
              silence();
              settle();
            }
            for (const clip of reading.audio) play(clip);
            if (reading.toolCalls.length > 0) void answerTools(reading.toolCalls, sessionId);
            if (reading.goingAway) callbacks.current.onError?.("Gemini is ending this voice session. Start it again to keep talking.");
          },
          onerror: (event: unknown) => {
            report(event);
            fail(withReason("The voice session had a problem. Nothing was changed by it.", event));
          },
          onclose: (event: unknown) => {
            report(event);
            fail(withReason(sessionRef.current ? "The voice session ended. Start it again to keep talking." : "Gemini voice could not connect just now. Nothing was changed.", event));
          },
        },
      });
      const session = (await Promise.race([
        connecting,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Gemini voice did not answer in time. Nothing was changed.")), LIVE_CONNECT_TIMEOUT_MS)),
      ])) as unknown as LiveSession;
      if (ended || stale()) {
        try {
          session.close();
        } catch {
          // Already closed.
        }
        return;
      }
      sessionRef.current = session;

      // The microphone, at whatever rate the device records, down to the
      // 16 kHz the Live API takes. A ScriptProcessor rather than a worklet:
      // no module to load, and the same behaviour in every engine.
      const source = inputContext.createMediaStreamSource(stream);
      const processor = inputContext.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (!sendingRef.current || !sessionRef.current) return;
        const pcm = floatToPcm16(downsample(event.inputBuffer.getChannelData(0), inputContext.sampleRate, LIVE_INPUT_RATE));
        keepTurnAudio(pcm);
        try {
          sessionRef.current.sendRealtimeInput({ audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${LIVE_INPUT_RATE}` } });
        } catch {
          // Closing: onclose tidies up.
        }
      };
      source.connect(processor);
      // Connected so the engine runs it; it writes nothing, so nothing is heard.
      processor.connect(inputContext.destination);
      sendingRef.current = true;
      setState("listening");
    } catch (caught) {
      // An attempt that already ended (and said why), or was stopped, needs nothing more.
      if (stale()) return;
      closingRef.current = true;
      teardown();
      if (caught instanceof MicrophoneError) {
        const kind = liveFailureKind(caught.thrown);
        callbacks.current.onError?.(
          kind === "denied" ? "WonderHome needs the microphone for a live conversation. Allow it in the browser's settings and try again." : "Gemini voice could not start just now.",
          kind,
        );
        return;
      }
      callbacks.current.onError?.(caught instanceof Error ? caught.message : "Gemini voice could not start just now.");
    }
  }, [answerTools, householdId, keepTurnAudio, play, reviseLine, settle, silence, state, teardown]);

  const pause = useCallback(() => {
    if (!sessionRef.current) return;
    sendingRef.current = false;
    silence();
    setPaused(true);
  }, [silence]);

  const resume = useCallback(() => {
    if (!sessionRef.current) return;
    sendingRef.current = true;
    setPaused(false);
    settle();
  }, [settle]);

  const stop = useCallback(() => {
    closingRef.current = true;
    teardown();
  }, [teardown]);

  useEffect(
    () => () => {
      closingRef.current = true;
      teardown();
    },
    [teardown],
  );

  const voiceStream = useCallback((): MediaStream | null => {
    const context = outputContextRef.current;
    const bus = voiceBusRef.current;
    if (!context || !bus || typeof context.createMediaStreamDestination !== "function") return null;
    const out = voiceOutRef.current ?? context.createMediaStreamDestination();
    voiceOutRef.current = out;
    bus.disconnect();
    bus.connect(out);
    return out.stream;
  }, []);

  const releaseVoice = useCallback(() => {
    const context = outputContextRef.current;
    const bus = voiceBusRef.current;
    if (!context || !bus || !voiceOutRef.current) return;
    bus.disconnect();
    bus.connect(context.destination);
  }, []);

  return { state, active, paused, start: () => void start(), pause, resume, stop, voiceStream, releaseVoice };
}

/** `getUserMedia` refused: what the browser threw, kept apart from Gemini's own errors. */
class MicrophoneError extends Error {
  constructor(readonly thrown: unknown) {
    super(thrown instanceof Error ? thrown.message : "The microphone could not be opened.");
    this.name = "MicrophoneError";
  }
}
