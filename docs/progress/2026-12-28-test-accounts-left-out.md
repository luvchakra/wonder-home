# Our own and test accounts are in no figure (16-021)

The owner asked that no analysis ever includes test accounts or the ones used for development.

## What was done
- **One rule, in the database:** `wonderapps_dashboard.left_out` lists the ids of the accounts, members and households no figure may count. An account is left out if it is platform staff, has an address reserved for testing (`.internal` included), matches a pattern in `wonderapps_dashboard.own_addresses`, or is listed by id in `wonderapps_dashboard.excluded_accounts`. A household goes when nobody who signs in and counts is left in it.
- **Where it applies here:** the platform-admin Overview (with "Nothing waits" and the HomeSend decisions), Households & people, the plans, and `new_members_by_source`. The lists behind the totals still show every account, with a "Not counted" badge.
- **The WonderApps portal** reads tables through its own read-only role. A script kept in the portal's project narrows that role's row policies with the same view. It must be run again whenever the role's policies are made anew.

## Checked
`test-left-out-rls.mjs` (each way to be left out, a shared household, every total, who may read the lists), and the overview, directory and member-source tests. The portal's script was tried on a local copy of the database first.

## Good to know
- **Never write one of our addresses here.** A new one is a row in `own_addresses` on live; a single test account is its id in `excluded_accounts`.
- Kept whole on purpose: open support grants, billing differences, AI key alerts, background jobs. They are things to act on.
- A real household whose every account was deleted stops counting too: nothing tells it from a deleted test home. Its past payments leave the figures with it.
- `hometalk_channel_events` names a household and no person, so a turn of ours by voice in a real household still counts there.
