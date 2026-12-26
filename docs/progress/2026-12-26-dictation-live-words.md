# The microphone shows words as they are said (04-043)

The owner tried HomeTalk's microphone on the live site on 2026-12-26: no words while speaking, a long wait after Stop,
and then no text at all.

## Cause

The live site has no Google speech key (none in Platform admin, none for the household), so the microphone uses the
browser's own recogniser. `use-speech-to-text.tsx` asked it only for a finished sentence:

- **No live words:** `interimResults` was off.
- **The wait after Stop:** Stop only asked the browser to finish. The screen stayed on "Listening…" until the browser's
  servers settled on a sentence.
- **No text:** when they settled on nothing, or the listen failed (no connection, no microphone), the attempt ended without
  a word on screen, and anything heard in between was dropped.

It had been so since dictation was written. The 2026-12-25 speed work (14-057) did not touch it. What the owner's browser
returned that day is not recorded, so whether its microphone or its connection also played a part is not known.

## What changed

- `voice/dictation.ts` runs one attempt: words are shown as they are heard, and Stop hands over what is on screen at once.
  The browser's polished sentence replaces it afterwards only if nobody has edited or sent the words.
- A pause to think no longer ends the listen. Four seconds without a new word does, and so does Stop.
- The box says "Getting ready… don't speak yet" until the microphone is open.
- Every attempt that gives no words says why, in all eight languages (`voiceNoWords`, and the talk button's sentences).
- Words already in the box stay; the spoken ones follow them. They used to be replaced.
- Chrome on Android repeats a long sentence from its first word; the repeats are dropped.
- With a Google speech key the words still come after the person finishes. That path now also reports silence, and Stop
  pressed during the browser's microphone question no longer leaves it recording for up to 30 seconds.

No paid service is used, and no audio goes anywhere it did not go before.

## Verified

- Unit tests for voice, voicelink, the shared components, messages and help: 409 pass. Typecheck clean.
- Browser at 360 px and 1280 px with a stand-in recogniser on a temporary page, since removed: Stop to text in the box
  took 6 ms, with no sideways scroll.
- Two new cases in `e2e/hometalk-talk-button.spec.ts` run in the nightly.

## Open

- Not tried with a real voice: the test browser has no speech service. The owner should try it once on their own computer.
- Live words with a Google speech key would need Google's paid streaming service.
