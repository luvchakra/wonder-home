# Voice typing in Firefox, read on the device (04-045)

Firefox's own recogniser returns no words (04-044). Given three ways on, the owner chose "Build free voice into WonderHome"
(2026-12-26): free, with a one-time download of about 80 MB in each Firefox browser.

## What it does

- The first tap on the microphone in Firefox asks before downloading, then shows how far it is. The files stay in the
  browser's own store, so later visits start straight away. A private window may have to download again.
- Speech is read in a worker on the device. Words show while they are said. Stop, or four quiet seconds, puts them in the box.
- English only. In any other language the tap says to use Chrome, as before. A household with a Google speech key still
  uses that, in every browser. WonderHome's own live conversation still can't listen in Firefox; Gemini Live can.

## Which model

Seven spoken test sentences (Indian-accented synthetic English, and Hindi), one processor thread:

| Model | Size | Time for a 4 s sentence | English | Hindi |
|---|---|---|---|---|
| Moonshine tiny | about 30 MB | 0.2 s | names and "paneer" wrong | no |
| **Moonshine base** | 63 MB | 0.4 s | ordinary words right, some names wrong | no |
| Whisper tiny | 40 MB | 1 s | poor | poor |
| Whisper base | 77 MB | 1.6 s | about the same as Moonshine base | writes Urdu letters |
| Whisper small | 248 MB | 4.3 s | best | good |
| Vosk small Indian English / Hindi | 37 / 44 MB | 0.7 s | loses names | very good |

Moonshine base is the only one of that accuracy quick enough to show words live on one thread. With the tokenizer
(4 MB) and the runtime (15 MB) the download is about 80 MB. Moonshine is MIT licensed, as is `onnxruntime-web`.

## How it is built

- `packages/core/src/voice/device/`: `model.ts` (files, pinned revision, SHA-256), `moonshine.ts` (decoding), `worker.ts`,
  `engine.ts` (one worker per page), `dictation.ts` (microphone, pauses, live words). `use-speech-to-text.tsx` picks it, and
  loads all of it only on a tap in Firefox, so no page grows for anybody else.
- The model comes from Hugging Face, not our hosting, so it costs no bandwidth. Each file is checked against its hash
  before use. The browser asks for a public file; no audio, household or member detail goes with it.
- Only built files may run WebAssembly and reach Hugging Face (`builtFileHeaders`, `docs/security/csp.md`). Pages may not.

## Checked

Production build, Firefox 162.0.2 on Linux, spoken test sentences through a virtual microphone, 500 and 1280 px wide:

- Offer, download, ready, words while speaking, and the text in the box 0.6 to 1.2 s after Stop.
- After a reload the microphone is ready in 0.5 to 2 s with no second download. It stops by itself after a pause.
- Silence says no words were caught. Escape cancels. No sideways overflow.
- "Not now", a download with the network cut, and "Try again" after it. Hindi says to use Chrome.
- 750 or so unit tests in the touched areas, typecheck, bundle checks and page-size budgets.

## Open

- Names are often misheard ("Diya" as "Dear", "Sunita" as "Sweetie Tide"). The words land in the box to be checked first.
- Not yet tried with a real voice, or on Firefox for Android.
- Hindi would need a second download (Vosk or a Hindi Whisper); not built.
