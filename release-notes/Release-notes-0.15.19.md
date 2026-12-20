# Release Notes — 0.15.19

This document collects the changes that go into the 0.15.19 release. Each PR merged for
this release should add its entry under the appropriate section below.

## Bug Fixes

- **Loop Out: the prepay routing fee limit follows the quoted prepay amount**
  ([#1858](https://github.com/Ride-The-Lightning/RTL/pull/1858),
  fixes [#1857](https://github.com/Ride-The-Lightning/RTL/issues/1857)). RTL sent a fixed
  limit of 36 Sats for routing the prepayment of a Loop Out, a value that matched the prepay
  amount Loop servers quoted when Loop was first integrated. With today's larger prepay the
  limit was too low for nodes without a cheap route to the Loop server, and the swap failed.
  The limit is now 10 Sats plus the "Max Routing Fee %" of the prepay amount in the quote
  (2% by default, the same as Loop's own client: 610 Sats for a prepay of 30,000), and the
  quote step shows that value before the swap is started. A Loop In quote no longer shows the
  two off-chain routing fee limits, which apply to a Loop Out only.
- **LND: an invoice is marked paid when the node reports states between open and settled**
  ([#1859](https://github.com/Ride-The-Lightning/RTL/pull/1859),
  fixes [#1856](https://github.com/Ride-The-Lightning/RTL/issues/1856)). RTL waited for an
  invoice's subscription to finish and then took the second update in it as the result. That
  is the settle only when nothing comes in between: an LND that reports `PENDING_SETTLE`
  before `SETTLED` (lnd master, after v0.21) left the invoice without a status and without the
  "paid" notice until the list was refreshed, and a hold invoice was shown as accepted only
  once it had settled. Each update is now sent to the browser as it arrives, RTL also follows
  the pending invoices it finds in the `ACCEPTED` and `PENDING_SETTLE` states after a restart,
  and the invoice table, the invoice information and the invoice lookup show the new
  `PENDING_SETTLE` state and the HTLC states `PENDING_SETTLE` and `FAILED`.
- **A request body that is not valid JSON gets RTL's usual error response**
  ([#1860](https://github.com/Ride-The-Lightning/RTL/pull/1860)). The body parser refuses such a
  body before any route runs, and the application's error handler answered by serialising the
  parser's error object, which is not the `{ message, error }` shape every other API error
  has and includes the body as it was received. The answer is now a 400 with
  `{ "message": "Invalid Request", "error": "The request body is not valid JSON." }`, and the
  log line for it is the same fixed text in place of the parser's message, which could quote
  the characters around the error. Covered by `test/backend/unreadable-request-body.test.mjs`.
- **LND: Loop Out is back in the Actions menu of an open channel**
  ([#1862](https://github.com/Ride-The-Lightning/RTL/pull/1862)). The menu item is shown for a
  node with a swap server configured, but the channels table looked for `swapServerUrl` on the
  node itself, where it has not been since the node settings moved under `settings` in 0.15.1,
  so the item never appeared. The table now reads `settings.swapServerUrl`, as the dashboard and
  the side navigation do. Covered by `channel-open-table.component.spec.ts`.

## Enhancements

- **LND: Easy Autoloop can be switched on and set up from the Loop page**
  ([#1863](https://github.com/Ride-The-Lightning/RTL/pull/1863),
  [#697](https://github.com/Ride-The-Lightning/RTL/issues/697)). The Loop page has a third tab,
  Autoloop, for the Easy Autoloop mode of the Loop daemon: with it on, Loop starts Loop Out swaps
  by itself whenever the total local balance of the node's channels is above a target. The tab
  shows the values the Loop daemon holds and lets you set the local balance target, the fee
  limit per swap, the fee budget and the budget period. Saving with the switch on always asks
  for confirmation and lists those four values first, because the swaps that follow are paid
  for without asking again; switching off does not ask. While it is on, "Easy Autoloop On" is
  shown beside the Loop page title, and the swap history has a "Started By" column (Manual,
  Easy Autoloop or Autoloop) that is part of the default columns; if you have customised the
  Loop table, add it under Node Config > Page Layout. Things to know:
  - Switching on also sets the Loop daemon's general autoloop switch, which Easy Autoloop needs,
    and switching off clears both, so no automatic swaps remain. Autoloop rules set with the
    `loop` command line are never changed, but Loop does not act on them while Easy Autoloop is
    on; the tab says so when such rules are in use.
  - The fee budget and its period are the Loop daemon's one autoloop budget, shared with those
    rules.
  - When fee limits per category were set with the command line, the fee limit field is locked
    and Loop applies its default limit to Easy Autoloop swaps.
  - Setting up the rules themselves is not part of this change.

  RTL's API gains `GET` and `POST /api/loop/autoloop`; the update reads the Loop daemon's
  parameters and sends them back with only these fields changed. Tested against loopd 0.35.4;
  a Loop daemon without Easy Autoloop gets a message saying so in place of the form. If a save
  fails, the tab shows the reason and reads the settings from the Loop daemon again, so it always
  shows what is in force. Covered by
  `test/backend/loop-autoloop.test.mjs`, `autoloop.component.spec.ts` and a new section of
  `docker/scripts/verify-loop.sh`.

## Dependencies

- **Node.js 26 is supported from 26.15.1** ([#1860](https://github.com/Ride-The-Lightning/RTL/pull/1860)).
  Node.js 26.15.1 fixes a critical issue in `JSON.parse()`
  ([Node.js advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)),
  which RTL uses for every request body. Node.js 22 and 24 are not affected, so the Docker
  image (Node.js 24, and 22 on 32-bit ARM) needs no change. **If you run RTL from source on
  Node.js 26, upgrade Node.js to 26.15.1 or later and restart RTL.** `engines.node`, the README
  and `CONTRIBUTING.md` now read 22.23.5 or later on the 22 line, 24.22.3 or later on the 24
  line, or 26.15.1 or later; Node.js 23 and 25, which Node.js no longer maintains, are outside
  the range.

## Developer Tooling

- **The regtest fixture has an LND node with BOLT 12 offers** ([#1865](https://github.com/Ride-The-Lightning/RTL/pull/1865),
  for [#1864](https://github.com/Ride-The-Lightning/RTL/issues/1864)). `docker/` gains `dave`, an
  LND 0.22.0 node on SQLite with `--protocol.bolt12-offers` and `--db.use-native-sql`, a channel
  to it from the Core Lightning node, and three seeded offers, two of them paid. RTL lists it as
  a sixth node.
