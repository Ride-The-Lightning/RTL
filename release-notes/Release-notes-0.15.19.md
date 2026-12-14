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
