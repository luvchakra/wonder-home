# Customer tickets from Feedback / complaints, built and off (16-023)

Owner, 2026-12-29: "once that is submitted, whether it's feedback or complaint or whatever, create a ticket in the system".

## How it works

- While the switch is on, a trigger on `app_feedback` queues each new message in `feedback_tickets` (`20261229100000`): its id, state and ticket number, no words and no person.
- After the person is thanked, `handOverTickets` sends it to `https://wonderapps.biz/api/customer-tickets` with the key the site already has (`PORTAL_EMAIL_KEY`). The hourly `webhooks` job on GitHub tries again what the portal didn't take, and gives up after a week.
- A removed message, by whatever path, leaves its row marked, and the portal is asked to forget it until it has. This goes on while the switch is off.
- Platform admin → Feedback / complaints has the switch, shows each ticket number, and opens one message at `?message=<id>`, the link a ticket carries. The overview tells staff of messages that got no ticket.

## Before turning it on

1. WonderApps said on 2026-12-29 that the address is live.
2. The owner agreed the privacy wording on 2026-12-29 (told by WonderApps). It is on `/legal#feedback` in this same change, on top of PR 763's words; `TERMS_VERSION` `notice-2026-12-29` covers both.
3. After the release: check the page, turn the switch on, send one message with "Test, please close".

## Limits

- A message edited after its ticket was made keeps the first words in the ticket: the portal has no "change".
- The ticket's own words go after 12 months there, by WonderApps' rule.
