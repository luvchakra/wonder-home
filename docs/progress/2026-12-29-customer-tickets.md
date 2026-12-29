# Customer tickets from Feedback / complaints, built and off (16-023)

Owner, 2026-12-29: "once that is submitted, whether it's feedback or complaint or whatever, create a ticket in the system".

## How it works

- While the switch is on, a trigger on `app_feedback` queues each new message in `feedback_tickets` (`20261229100000`): its id, state and ticket number, no words and no person.
- After the person is thanked, `handOverTickets` sends it to `https://wonderapps.biz/api/customer-tickets` with the key the site already has (`PORTAL_EMAIL_KEY`). The hourly `webhooks` job on GitHub tries again what the portal didn't take, and gives up after a week.
- A removed message, by whatever path, leaves its row marked, and the portal is asked to forget it until it has. This goes on while the switch is off.
- Platform admin → Feedback / complaints has the switch, shows each ticket number, and opens one message at `?message=<id>`, the link a ticket carries. The overview tells staff of messages that got no ticket.

## Before turning it on

1. WonderApps says the address is live (it answered 404 on 2026-12-29).
2. The owner agrees the privacy wording, and it is published. The page doesn't mention feedback today.

## Limits

- A message edited after its ticket was made keeps the first words in the ticket: the portal has no "change".
- The ticket's own words go after 12 months there, by WonderApps' rule.
