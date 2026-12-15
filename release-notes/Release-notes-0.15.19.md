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
