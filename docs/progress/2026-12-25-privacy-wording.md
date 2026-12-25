# Settings and Help promise only the privacy WonderHome gives

Story 15-015 (ticket HOME-31), 2026-12-25.

## What was wrong
Settings → AI Assistant and the guide said more than the code does:

| It said | What happens |
|---|---|
| Names are replaced before anything leaves | Only in HomeTalk answers (`minimiseContext`). HomeSend files, photos and messages go as they are, and Gemini Live hears names |
| The provider is asked not to keep what is sent; the AI service keeps nothing | No provider call sends such a request. AI companies may keep content for a limited time under their own terms |
| A tick box let the provider keep what is sent | `allowRetention` was saved and shown, and nothing acted on it |
| Never more than 12 things at a time | The HomeTalk fact budget is higher (`FACT_BUDGET`) |
| "Don't share" keeps everything spoken away from Google | It stops Gemini Live only. The phone, browser or chosen speech service still hears it, and that can be Google's |
| Household data is never used to train models | True of WonderHome. The AI companies follow their own terms |

## What changed
- The wording, in all eight languages: the sharing summary and form, the voice
  choice, the plan's AI line, two guide sections and the training FAQ.
- The retention tick box and its settings-search entry are removed.
  `allowRetention` stays in the stored policy and is saved as `false`.
- `describeDataUse` mirrors the new lines; its test now also refuses the old promises.

No migration, and nothing about what is sent has changed.

## Left open
- The landing page ("never training data"), the sign-up line and `/legal` make
  similar claims. They belong with the Terms and Privacy Policy (HOME-03),
  which wait on the owner.
