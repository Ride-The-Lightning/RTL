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

- **Core Lightning: Export QR code downloads the offer's PDF again**
  ([#1866](https://github.com/Ride-The-Lightning/RTL/pull/1866)). The export passed its fonts to
  pdfmake the way version 0.2 took them; with pdfmake 0.3 no file was produced. The fonts are now
  registered the 0.3 way, and the PDF template is shared with the new LND offers table. An offer
  without an amount now reads "Pay Any Amount" on the card, in place of "Open amount". Covered by
  `offer-qr-pdf.spec.ts`, which builds a document.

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

- **LND: create BOLT 12 offers and receive payments to them**
  ([#1866](https://github.com/Ride-The-Lightning/RTL/pull/1866),
  [#1864](https://github.com/Ride-The-Lightning/RTL/issues/1864)). LND 0.22.0 can receive
  payments to its own BOLT 12 offers. On such a node, Lightning > Transactions has an Offers tab
  between Invoices and Lookup:
  - **Create Offer** takes a description, an amount (leave it blank to let the payer choose), an
    expiry in days, and Multiple Items with an optional Maximum Items, which lets a payer buy
    more than one item in a single payment. Everything is optional, except that an offer with an
    amount needs a description. Blinded Path is on by default: the offer then does not carry the
    node's ID and is reached through a channel peer, so it needs a channel with a peer that
    relays onion messages. Switched off, the offer contains the node's ID, and the dialog says
    so. The new offer is shown as text and QR code.
  - The table lists each offer with its status (active, disabled or expired). The Actions menu of
    a row has View Info, Copy Offer, View Payments, Export QR code (a PDF, for an active offer),
    and Disable Offer or Enable Offer. Disabling asks first: a disabled offer gives payers no new
    invoice and takes no payment.
  - A payment to an offer is an invoice in the Invoices tab, marked with a tag before its memo;
    its details name the offer, the quantity and the payer's note. View Payments opens the
    Invoices tab filtered to one offer, among the invoices loaded there. When an offer is paid
    while RTL is open, a message says so and the invoice appears in the list.

  Things to know:
  - LND needs `protocol.bolt12-offers` and `db.use-native-sql`, on a SQLite or Postgres database.
    Without them the tab says what the node needs in place of the table. On LND older than 0.22.0
    the tab is not shown.
  - LND 0.22.0 cannot pay an offer, so there is nothing for that here.
  - To hear about paid offers, RTL keeps one invoice stream open to an LND node that has offers
    switched on, while that node is open in a browser.

  RTL's API gains `GET` and `POST /api/lnd/offers`, `POST /api/lnd/offers/disable` and
  `POST /api/lnd/offers/enable`; hashes are hex. Covered by `test/backend/lnd-offers.test.mjs`,
  `lnd-invoices-bolt12.test.mjs`, `lnd-offer-invoice-stream.test.mjs` and the specs beside the new
  components.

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

- **Node.js 22.24.0 / 24.24.0: the Docker image moves to the December 2026 Node.js security
  releases** ([#1871](https://github.com/Ride-The-Lightning/RTL/pull/1871),
  [Node.js advisory](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)).
  `Dockerfile` builds on `node:24-alpine` (and `node:22-alpine` for 32-bit ARM), so the v0.15.19
  images are built on Node 24.24.0 and 22.24.0. None of the fixes reaches RTL as deployed: they are
  in Node's HTTP/2 and TLS servers, its permission model, and TLS and crypto options RTL does not
  use. The supported range in `engines.node` is unchanged; if you run RTL from source, updating
  Node.js to the current release of your line is recommended all the same. No RTL code changes.

- **Runtime packages updated: `ws` 8.23.4, `engine.io-client` 6.6.9, `semver` 7.8.6**
  ([#1868](https://github.com/Ride-The-Lightning/RTL/pull/1868)). `ws` carries RTL's WebSocket
  connections to the browser and to Eclair, and `engine.io-client` the one to Core Lightning; both
  move to their current releases, which include upstream fixes published since the versions RTL
  pinned. `semver` is used by `jsonwebtoken` and is pinned for it with an override, because the
  top-level copy is held at an older version by the Angular build tools. With these,
  `npm audit --omit=dev` reports no findings. No RTL code changes.

- **Build and test tooling updated** ([#1869](https://github.com/Ride-The-Lightning/RTL/pull/1869)).
  The Angular CLI packages move to 20.3.43, `cross-spawn`, `tar`, `hono` and `engine.io` to their
  current compatible releases, and `vite`, `websocket-driver` and `http-proxy-middleware` are held
  at current releases with overrides, because their parent packages ask for older ones. These
  packages are used to develop and build RTL and are not part of an installation.

## Developer Tooling

- **The regtest fixture has an LND node with BOLT 12 offers** ([#1865](https://github.com/Ride-The-Lightning/RTL/pull/1865),
  for [#1864](https://github.com/Ride-The-Lightning/RTL/issues/1864)). `docker/` gains `dave`, an
  LND 0.22.0 node on SQLite with `--protocol.bolt12-offers` and `--db.use-native-sql`, a channel
  to it from the Core Lightning node, and three seeded offers, two of them paid. RTL lists it as
  a sixth node.
