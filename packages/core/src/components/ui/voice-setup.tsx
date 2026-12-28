"use client";

import { Button } from "./button";
import { NotReadyYet } from "./not-ready-yet";
import type { TalkComposerLabels } from "./talk-composer";
import type { SpeechSetup } from "./use-speech-to-text";

/** English, for a screen that passes no words of its own; kept here because only Firefox loads this file. */
const ENGLISH = {
  deviceVoiceOffer: "Voice typing in this browser needs a one-time download of about 80 MB. After that, your voice is turned into words on this device and isn't sent anywhere.",
  deviceVoiceDownload: "Download",
  deviceVoiceNotNow: "Not now",
  deviceVoiceLoading: "Getting voice typing ready… {percent}%",
  deviceVoiceReady: "Voice typing is ready. Tap the microphone and speak.",
  deviceVoiceFailed: "The download didn't finish. Check your internet connection, then try again.",
  deviceVoiceRetry: "Try again",
  deviceVoiceWait: "Don't speak yet. You'll see a message here when it's ready.",
};

type VoiceSetupLabels = Partial<Pick<TalkComposerLabels, keyof typeof ENGLISH>>;

/** Firefox's one-time download: asked first, then how far it is, then what to do. */
export default function VoiceSetup({ setup, labels: given, onAccept, onDismiss }: { setup: SpeechSetup; labels: VoiceSetupLabels; onAccept: () => void; onDismiss: () => void }) {
  const labels = { ...ENGLISH, ...given };
  const words = {
    offer: labels.deviceVoiceOffer,
    loading: labels.deviceVoiceLoading,
    ready: labels.deviceVoiceReady,
    failed: labels.deviceVoiceFailed,
  }[setup.step];
  if (setup.step === "loading") {
    const progress = words.replace("{percent}", String(setup.percent));
    return (
      <div className="mb-2">
        <NotReadyYet title={progress} hint={labels.deviceVoiceWait} quiet>
          <progress aria-label={progress} max={100} value={setup.percent} className="mt-1.5 h-1.5 w-full accent-[var(--wh-attention)]" />
        </NotReadyYet>
      </div>
    );
  }
  return (
    <div className="mb-2 rounded-[1.375rem] bg-[var(--wh-primary-soft)] px-4 py-3 text-sm leading-relaxed text-[var(--wh-foreground)]">
      <p role="status">{words}</p>
      {setup.step === "offer" || setup.step === "failed" ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" onClick={onAccept}>
            {setup.step === "offer" ? labels.deviceVoiceDownload : labels.deviceVoiceRetry}
          </Button>
          <Button type="button" variant="quiet" onClick={onDismiss}>
            {labels.deviceVoiceNotNow}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
