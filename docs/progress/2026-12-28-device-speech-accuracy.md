# Voice typing in Firefox hears better, and says when to wait (04-046)

The owner tried 04-045 in Firefox (2026-12-28): "it works now. but transcribed text is not correct soetimes, also show this
message when reqyured", the message being Gemini Live's "Getting ready… don't speak yet". No wrong example came with it.

## More accurate, same download

| Reading | 60 real recordings, wrong words | 32 home sentences, wrong words | Names and home words right |
|---|---|---|---|
| Before | 14.5% | 30.9% | 16 of 52 |
| Now | 13.4% | 17.6% | 37 of 52 |

The real recordings are Indian English speakers from Common Voice, reading encyclopedia sentences. The home sentences are
computer voices modelled on Hindi speakers. British against American spelling counts as wrong in both rows, so read
the change, not the level.

- **A careful reading** (`voice/device/moonshine.ts`): the model weighs four readings instead of taking the likeliest piece each
  time. It runs at a pause and after Stop. Words still being said use the quick one.
- **Favoured words** (`home-words.ts`): the family's names and about 50 home words win a close call. No favoured word turned up
  where it wasn't said in any of the 102 recordings, ten of them chosen to sound similar. The names go from the page to the worker and nowhere else.
- **The end of the last word**: tapping Stop on the last word cut its sound off. The microphone now stays open 0.3 s longer then.

Tried and left out:

- Whisper small (248 MB, three times the download): 12.2% against 14.8% on the 57 real recordings both read, about ten times slower.
- Moonshine v2 small (about 180 MB): no better on home sentences.
- Turning off the browser's echo, noise and volume handling: no difference beyond chance.

## When to wait

One amber notice with a turning ring (`not-ready-yet.tsx`) now covers every wait. Before, dictation showed the same words
in blue without a spinner, only once the microphone was being opened, and the download didn't say to wait.

- From the tap until the microphone is open: "Getting ready… don't speak yet", in every browser.
- During Firefox's download: how far it is, and "Don't speak yet".
- The steps under the box no longer say Listening before it is.

## Checked

- Production build, Firefox 162.0.2 at 500 and 1280 px with spoken sentences: the notice shows within 20 ms of the tap; the text is in the
  box 0.3 to 1.7 s after Stop (0.6 to 1.2 s before this).
- Chromium at 360 and 1280 px with a stand-in recogniser. No sideways overflow.
- HomeTalk's page is no heavier: the download panel loads only in Firefox.

## Open

- Not live: held for the next grouped release (Vercel's free hours).
- Still wrong at times: "geyser" came out as "guys around" in the browser, "Kabir" as "Kadar". Real wrong examples from the owner would show what to favour next.
- English only.
