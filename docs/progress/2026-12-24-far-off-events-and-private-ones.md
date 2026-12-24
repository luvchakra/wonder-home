# Events months away, "And Paati?", and private events in HomeTalk (2026-12-24)

The owner, 2026-12-24: "Check and fix this issue", on the two items left open by `2026-12-24-live-model-readings.md`.

## Found and fixed

- **Private events (security).** `household_context` is built with the service role and read without RLS. Its events did
  not carry `visibility`, so a private event, or one for its participants only, was among the facts HomeTalk could answer
  another adult, child or helper from. The Calendar itself was never affected. Now `listEvents` reads `visibility`, the stored
  item carries it with its owner, and `filterForViewer` applies the database's own rule (`wh.may_see_event`; an Admin
  sees no more). A stored row from before this is rebuilt, never read. A changed day of a repeating event
  (`event_exceptions`) is kept only when the viewer's own session can see the event. Nobody is known to have been shown
  one: there were no real users on live.
- **Months away.** The store reaches 400 days, so production had these events; the evaluation's HomeBrain did not. It now
  reads the later events too, held to who may see them. What production did miss: an event asked for by one telling word
  of its title ("Goa" for "Goa trip", `eventsNamedByAWord` in `homebrain/grounding.ts`), and an all-day event was said
  as "at 12:00am"; it is now said as its days.
- **"And Paati?"** after Thatha's appointment: when the model says there is none, the reply is "nothing on record", no
  longer a list of Paati's other events (`homebrain/turn.ts`, `onThePoint`). The evaluation now sends the earlier turns
  with a follow-up, as the app does.
- **"And Tara?"** (HT-67) was answered from the calendar alone about 1 time in 12, without her homework; a bare "and
  <person>?" now always reads all of that person's records (`turn-lead.ts`).

## Verified

- Real model: every HomeBrain case and HomeTalk's questions, 148/149; the miss, HT-90, then passed 6 of 6. HB-57 and
  HB-61 passed 9 of 9 each. After merging the speed work (#682): HT-67 20 of 20, HT-66 38 of 40 over all repeats.
  No full provider run.
- Offline: evaluation 547/547, unsafe 0/89, HB-57 and HB-61 now gated; related unit tests (3367), typecheck, build.
- No migration and no screen changed; not driven in a browser.

## Open

- HT-66's rare miss names Venkat, usually as someone at her own temple visit; not seen naming Thatha's appointment.
- `gift_plans` are visible to the whole household by their own RLS policy, so a surprise gift's plan is too. Not changed.
