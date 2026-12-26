# Voice typing in Firefox, and a browser that gives no words (04-044)

After 04-043 went live the owner spoke into HomeTalk again and saw "I didn't catch any words". The browser was Firefox.
The same button works in Chrome on the same computer, which also confirms 04-043 with a real voice.

## Cause

Firefox 160 (November 2026) switched on a recogniser of its own on computers. It asks for a 141 MB download the first
time, and then returns no words.

Checked on Firefox 162.0.2 for Linux with a synthetic English voice played into a virtual microphone:

- Stop before answering Firefox's download question gave the owner's message exactly.
- With the download finished, Firefox reported sound starting and ending, then "no match". Two different sentences,
  `en-IN` and `en-US`, `continuous` and `interimResults` on and off, the microphone and a direct audio track all gave nothing.
- The same happened calling `SpeechRecognition` directly, without WonderHome's code.

The owner, after choosing Continue, still got no words. Why Firefox returns nothing is not known; no matching Mozilla
report was found.

## What changed

- Firefox counts as a browser that cannot listen (`listensWithoutWords`, `voice/recognition.ts`), as it did before 160. The
  microphone stays, and a tap says at once to use Chrome or type. Nobody is asked for the download. It applies to
  WonderHome's own live conversation too; Gemini Live does not use the browser's recogniser and is unchanged.
- In other browsers on a computer, `voice/sound-check.ts` measures only how loud the microphone is while the recogniser
  listens. Sound with no words now says the browser couldn't do it, not "check your microphone". An unreachable speech
  service says the same. Nothing is recorded or sent. Phones are left out, since a second listener can silence the first.
- Stop before the microphone has opened says voice couldn't start, rather than that nothing was heard.

## Verified

- 419 unit tests in the touched areas; typecheck.
- Firefox 162.0.2: a tap says to use Chrome and shows no download question.
- Chromium at 360 px and 1280 px, with a stand-in recogniser that never answers: test tone gives the browser message,
  silence gives the microphone message, and the microphone is released.

## Open

- The owner was asked whether Firefox should use WonderHome's Google key (small cost) or a speech model of our own.
- Try a newer Firefox now and then, and remove the block once it returns words.
