# RTL regtest dev fixture

### NOT suitable for production. Development only. Every credential here is throwaway.

A self-contained regtest network for developing and testing RTL: `bitcoind`, four
LND nodes, a Core Lightning node, an Eclair node, and RTL wired to all six.

```
alice  --[ 5,000,000 sat ]--> bob --[ 3,000,000 sat ]--> carol
cln    --[ 4,000,000 sat ]--> alice
cln    --[ 2,000,000 sat ]--> dave
eclair --[ 3,500,000 sat ]--> bob
```

## Topology

```mermaid
flowchart TB
    subgraph chain["Chain backend"]
        bitcoind["bitcoind (regtest)<br/>RPC · ZMQ rawblock/rawtx · ZMQ hashblock"]
    end

    subgraph ln["Lightning nodes"]
        alice["alice (LND)"]
        bob["bob (LND)<br/>forwards payments"]
        carol["carol (LND)"]
        dave["dave (LND 0.22.0)<br/>BOLT 12 offers"]
        cln["cln (Core Lightning)"]
        eclair["eclair (Eclair)"]
    end

    alice =="5M sat"==> bob
    bob =="3M sat"==> carol
    cln =="4M sat"==> alice
    cln =="2M sat"==> dave
    eclair =="3.5M sat"==> bob

    alice -.-> bitcoind
    bob -.-> bitcoind
    carol -.-> bitcoind
    dave -.-> bitcoind
    cln -.-> bitcoind
    eclair -.->|"dedicated 'eclair' wallet<br/>+ hashblock ZMQ"| bitcoind

    rtl["RTL<br/>localhost:3000"]
    rtl -->|"REST + macaroon"| alice
    rtl -->|"REST + macaroon"| bob
    rtl -->|"REST + macaroon"| carol
    rtl -->|"REST + macaroon"| dave
    rtl -->|"clnrest + rune"| cln
    rtl -->|"HTTP API + basic auth"| eclair
```

Thick arrows are channels (opener → peer), dotted arrows the chain backend each node
uses, and solid arrows how RTL reaches each node.

bob sits in the middle so it accrues forwarding history, which is what gives RTL's
routing screens something to show. Two nodes would leave them empty. The `cln`
(Core Lightning) node gives RTL's CLN screens a real backend — it talks to RTL over
clnrest with rune auth. The `eclair` node does the same for RTL's Eclair screens —
RTL talks to its HTTP API with basic auth.

The Core Lightning image is the official [`elementsproject/lightningd`](https://hub.docker.com/r/elementsproject/lightningd)
and the LND nodes use the official [`lightninglabs/lnd`](https://hub.docker.com/r/lightninglabs/lnd).
bitcoind (Bitcoin Core 32.1) and Eclair (0.14.10) are **built locally** from their projects'
official release artifacts, because no maintained multi-arch image of a current release exists:
Polar stopped at bitcoind 30.0 and Eclair 0.13.1, and `acinq/eclair` is amd64-only with no
current versioned tag. Eclair 0.14.8+ needs Bitcoin Core 32. Everything is multi-arch
(amd64 + arm64), so this works on Apple Silicon.

| Image | Built from | Pinned by |
|---|---|---|
| `docker/bitcoind/` | `bitcoin-32.1-{x86_64,aarch64}-linux-gnu.tar.gz` from bitcoincore.org on `debian:bookworm-slim` | SHA-256 per architecture, from the release's `SHA256SUMS` |
| `docker/eclair/` | `eclair-node-0.14.10-2f91c40-bin.zip` from ACINQ's GitHub release on `eclipse-temurin:21-jre-noble` | SHA-256 from the release's `SHA256SUMS.asc` |

The build fails if a download does not match its hash. To bump either one, verify the new
release's signatures first (each Dockerfile says how), then update the version and hashes.
The first `docker compose up` builds both images (a minute or two); later runs reuse them.
After changing a Dockerfile, rebuild with `docker compose build bitcoind eclair`.

**The LND nodes deliberately run two versions**, so that version-gated UI can be checked
against a node on either side of a gate without editing the fixture:

| Node    | LND version    |
|---------|----------------|
| `alice` | `v0.21.8-beta` |
| `bob`   | `v0.21.8-beta` |
| `carol` | `v0.21.8-beta` |
| `dave`  | `v0.22.0-beta` |

No node runs LND 0.20, as `bob` did while bitcoind was on 31: on Bitcoin Core 32 it stops at
startup with `node backend does not support taproot`. Core 32 no longer lists taproot among the
deployments of `getdeploymentinfo`, and LND reads the call's `script_flags` only from 0.21.0.

LND comes from `lightninglabs/lnd` rather than Polar because Polar publishes nothing newer than
`0.20.0-beta`; that image's entrypoint is already
`lnd`, so the `command:` lists start at the first flag, and its datadir is `/root/.lnd` rather
than Polar's `/home/lnd/.lnd` — which is why `bin/ln-cli` and `scripts/seed.sh` pass `--lnddir`.

`dave` is there for **BOLT 12 offers**, which LND can receive payments to from 0.22.0. Offers
need `--protocol.bolt12-offers` and `--db.use-native-sql`, and native SQL needs a SQL database,
so `dave` alone runs on SQLite. It is a fourth node and not an upgrade of one of the others
because a node cannot change its database and keep its wallet, and the other three cover LND's
default database. Its one channel comes from `cln`, for two reasons: LND 0.22.0 cannot pay an
offer, so `cln` is the payer, and an offer is blinded by default, with paths that start at a
channel peer. Three states are worth knowing when testing offers:

| Node | `GET /v2/invoices/offers` answers |
|---|---|
| `dave` (0.22.0, offers on) | `200` with the offers |
| a 0.22.0 node without the two options | `400`, `BOLT 12 offers are disabled: start lnd with --protocol.bolt12-offers and --db.use-native-sql` |
| `alice`, `bob`, `carol` (before 0.22.0) | `404` |

To pay one of `dave`'s offers by hand:

```bash
OFFER=$(bin/ln-cli dave createoffer --description="test" --amt_msat=5000000 | grep -o 'lno1[^"]*')
INV=$(docker compose exec -T cln lightning-cli --network=regtest fetchinvoice "$OFFER" | grep -o 'lni1[^"]*')
docker compose exec -T cln lightning-cli --network=regtest pay "$INV"
bin/ln-cli dave listinvoices      # the paid invoice carries bolt12_detail
```

## Requirements

Docker with Compose v2 (`docker compose`, not `docker-compose`).

## Quick start

From this directory:

```bash
docker compose up -d          # bitcoind, alice, bob, carol, dave, cln, eclair, rtl
./scripts/seed.sh             # fund, connect, open channels, make payments
```

To also bring up the BTCPay single-sign-on harness, add `--profile sso` — see
[BTCPay SSO harness](#btcpay-sso-harness). To test RTL's Loop screens against a regtest
Loop server, add `--profile loop` — see [Loop harness](#loop-harness).

Then open <http://localhost:3000> — password `rtldev`. All six nodes (alice, bob,
carol, cln, eclair, dave) appear in the node switcher.

Tear down, discarding all state:

```bash
docker compose down -v
```

## What the seed creates

| | |
|---|---|
| On-chain | 10,000,000 sats each on alice, bob, carol, cln and eclair, confirmed (dave gets none) |
| Channels | alice→bob 5,000,000 · bob→carol 3,000,000 · eclair→bob 3,500,000 sats (1,000,000 pushed each) · cln→alice 4,000,000 · cln→dave 2,000,000 sats (no push) |
| Routed payments | 5 × alice→carol via bob (10k, 25k, 50k, 75k, 100k sats) |
| Direct payments | 2 × alice→bob (5k, 15k sats) · 2 × eclair→bob (8k, 18k sats) |
| Open invoices | 2 unpaid on carol (20k, 40k sats) · 1 unpaid on eclair (30k sats) |
| Offers | 3 on dave: 21k sats naming the node, 34k sats blinded, any amount naming the node · cln pays the first two once each |
| Personas | alice + bob + cln + eclair OPERATOR, carol + dave MERCHANT |

## Determinism

Every amount and payment in `scripts/seed.sh` is fixed. A fresh run always produces
identical state, so screenshots taken before and after a change differ only by the
change. **Do not introduce randomness.**

The seed is deterministic but deliberately *not* idempotent — running it twice would
fund every node again and open a second set of channels. It refuses to run against an
already-seeded network. To start over:

```bash
docker compose down -v && docker compose up -d && ./scripts/seed.sh
```

## Helpers

```bash
bin/b-cli getblockcount                    # bitcoin-cli
bin/b-cli -rpcwallet=rtldev getbalance
bin/ln-cli alice getinfo                   # lncli, node name required
bin/ln-cli bob listchannels
bin/ln-cli bob fwdinghistory               # forwarding history
bin/e-cli getinfo                          # eclair-cli
bin/e-cli channels
bin/sso-url                                # BTCPay-style SSO link (needs --profile sso)
bin/loop-cli listswaps                     # loop CLI against loopd (needs --profile loop)
docker compose exec cln lightning-cli --network=regtest listpeerchannels   # Core Lightning
```

Logs:

```bash
docker compose logs -f rtl
docker compose logs alice
```

## BTCPay SSO harness

BTCPay Server bundles RTL and runs it in single-sign-on mode, reached through a very
different entry path than the standalone login: no password, a rotating cookie, and a
reverse proxy in front. That path has broken before without the standalone flow
noticing, so the fixture can reproduce it.

It is behind a compose profile, so a plain `docker compose up -d` does not start it:

```bash
docker compose --profile sso up -d
./scripts/verify-sso.sh          # 11 assertions over the whole entry path
open "$(bin/sso-url)"            # or click through it yourself
```

`bin/sso-url` prints the link BTCPay renders on its Services page. Following it lands
you in RTL already authenticated, against the `alice` node.

### How the flow works

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as rtl-sso-proxy<br/>(stands in for traefik)
    participant R as rtl-sso<br/>(RTL_SSO=1)
    participant C as .cookie<br/>(shared volume)

    R->>C: writes 64 random bytes at startup
    Note over B: bin/sso-url reads the cookie —<br/>BTCPay reads the same file
    B->>P: GET /rtl/api/authenticate/cookie?access-key=<cookie>
    P->>R: same URI, prefix passed through
    R-->>B: not a registered route → catch-all:<br/>mints XSRF-TOKEN, serves index.html
    B->>P: POST /rtl/api/authenticate<br/>{ PASSWORD, sha256(access-key) }
    P->>R: 
    R->>C: matches → rotates the cookie
    R-->>B: JWT
```

The frontend takes the access-key out of the address before its first request, and posts
it whenever the link carries one, also in a tab that is logged in already; the page is
served with `Referrer-Policy: no-referrer`.

The three services are `rtl-sso-config-init` (stages `rtl/RTL-Config.sso.json`, same
copy-into-a-volume dance as the standalone RTL), `rtl-sso` (RTL with `RTL_SSO=1`,
`RTL_COOKIE_PATH` and `LOGOUT_REDIRECT_LINK` — the env block is lifted verbatim from
BTCPay's own compose fragment), and `rtl-sso-proxy` (nginx standing in for BTCPay's
traefik). `RTL_IMAGE` overrides both RTL containers at once, so a branch build gets
tested through both entry paths.

It is a second RTL container rather than a flag on the first because RTL picks one
authentication mode at startup — SSO and the password login cannot coexist in one
instance. Both are up at the same time on different ports.

### Things this makes visible

**No prefix stripping anywhere.** RTL is built with `<base href="/rtl/">` and mounts
every route under `baseHref '/rtl'`, so BTCPay's traefik — and the nginx here — pass
`/rtl/…` through unmodified. The proxy deliberately 404s everything outside `/rtl`, so
a request escaping the prefix shows up as a failure instead of being quietly served.

**The entry URL is not a real route.** `/rtl/api/authenticate/cookie` matches nothing in
`server/routes/shared/authenticate.ts`; it falls through to the catch-all in
`server/utils/app.ts`, which is what mints the `XSRF-TOKEN` cookie and serves the SPA.
The access-key is the raw cookie file content — the frontend sha256s it before posting
and the backend compares against `sha256(cookieValue)`.

**`GET /rtl/` mints no CSRF token.** That path is served by `express.static`, which
sits *above* the catch-all, so a client entering there has no `XSRF-TOKEN` and its first
POST gets a 403. Only the catch-all mints one. This is long-standing behaviour, not a
regression — but it is why `verify-sso.sh` always seeds its cookie jar from the entry
URL, and worth remembering before concluding that CSRF is broken.

**The cookie is effectively single-use.** Authenticating rotates it, so a stale
`bin/sso-url` link fails. BTCPay re-reads the file on every page render, which is why
this is invisible in normal use.

### What it does not cover

BTCPay itself is not here — no postgres, nbxplorer or btcpayserver container. So this
does not exercise BTCPay *generating* the link, its Services page, or its own upgrades.
For that, run BTCPay's own regtest stack and point it at a local image:

```bash
# in a btcpayserver-docker checkout, after building an RTL image locally
docker build -t shahanafarooqui/rtl:dev /path/to/RTL
# then edit the rtl image tag in the generated docker-compose, or set it in
# docker-compose-generator/docker-fragments/bitcoin-lnd.yml before generating
```

That tests the real composition rather than this reconstruction of it; the harness here
is the fast everyday check.

## Loop harness

RTL's Loop screens (**Services → Loop**, LND only) talk to a Loop client daemon, `loopd`,
which swaps against a Loop server. Lightning Labs publishes a regtest-only build of that
server, so the fixture can run the whole path and take a Loop Out and a Loop In to
completion.

It is behind a compose profile, so a plain `docker compose up -d` does not start it:

```bash
docker compose --profile loop up -d
./scripts/seed.sh                # once, on a fresh network
./scripts/verify-loop.sh         # 23 assertions, two real swaps
```

Then open <http://localhost:3002> — password `rtldev` — for an RTL on `alice` with Loop
enabled. Tear down with `docker compose --profile loop down` (add `-v` to discard state).

```mermaid
flowchart LR
    rtl["rtl-loop<br/>localhost:3002"] -->|"REST + loop.macaroon"| loopd
    loopd -->|"gRPC, no TLS"| loopserver
    loopd -->|"gRPC + macaroon"| alice["alice (LND)"]
    loopserver -->|"gRPC + macaroons"| bob["bob (LND)"]
    loopserver -.-> bitcoind
    alice =="5M sat"==> bob
```

| Service | Image | Role |
|---|---|---|
| `loopserver` | `lightninglabs/loopserver:v0.1.1` | The swap server, on `bob`. Closed source, regtest only. |
| `loopd` | `lightninglabs/loop:v0.35.4-beta` | The Loop client daemon, on `alice`. REST on `loopd:8081`. |
| `rtl-loop-config-init` | `busybox` | Stages `rtl/RTL-Config.loop.json`, as for the standalone RTL. |
| `rtl-loop` | `RTL_IMAGE` | RTL with `swapServerUrl` and `swapMacaroonPath` set on `alice`. |

The server and the client have to sit on different LND nodes, because a node cannot pay
itself, and need channel liquidity between them. The seed already provides that: the
alice→bob channel carries the off-chain legs, and both nodes hold on-chain funds for the
HTLCs.

This follows the ["Using the Loop server in an existing setup"](https://github.com/lightninglabs/loop/tree/master/regtest#using-the-loop-server-in-an-existing-setup)
section of Loop's regtest guide rather than that directory's own compose file. The server
runs with `--insecure` and the client with `--server.notls`, which leaves out the Aperture
(L402) proxy and its etcd. Every call RTL makes works without them.

It is a second RTL container rather than Loop settings on the first so that the standalone
RTL is the same whether or not the profile is up; with `swapServerUrl` set there, it would
show a Loop menu that fails whenever `loopd` is not running. `RTL_IMAGE` overrides
`rtl-loop` together with the other RTL containers.

### Swapping by hand

A swap only moves when blocks are mined. Start one in the UI, then mine a block at a time
until it reaches `SUCCESS` (two or three blocks):

```bash
ADDR=$(bin/b-cli -rpcwallet=rtldev getnewaddress)
bin/b-cli -rpcwallet=rtldev generatetoaddress 1 "$ADDR"
bin/loop-cli listswaps
```

Tick **Fast** on a Loop Out. Without it the server holds the HTLC for up to 30 minutes,
waiting for other swaps to batch with.

### Things to know

**`verify-loop.sh` moves funds.** Each run swaps 500,000 sats out and back in, and pays
fees both ways, so alice's balances are no longer the seeded ones afterwards. Reset with
`down -v` and a fresh seed before taking screenshots that have to be reproducible.

**`loopd` waits for `alice` to sync.** After a restart the chain tip is old, LND reports
itself out of sync (see below), and until a block arrives `loopd` serves nothing, so every
Loop call RTL makes fails. `verify-loop.sh` mines a block first for this reason.

**`loopserver` has a fixed address** (`172.30.0.16`), like the Lightning nodes. `loopd`
keeps dialling the address it first resolved, so a server restart that changed it left
RTL's Loop screens with a 503, "Unable to Connect to Loop Server", until `loopd` restarted.

**RTL reads `loop.macaroon` from the `loopd_data` volume**, mounted read-only at `/loop`,
so `swapMacaroonPath` is `/loop/regtest`. `loopd`'s REST listener serves TLS with a
self-signed certificate, which RTL accepts.

### What it does not cover

Static address Loop In, which RTL has no screens for, and the L402 payment a client makes
to a production Loop server through Aperture.

## End-to-end suite

`npm run e2e`, from the repository root, drives RTL's own screens in a browser against real
nodes and reports which step works on which implementation. It is separate from
`npm run test`, which needs no Docker, and takes about 15 minutes.

```bash
npm run e2e                      # build this checkout, start the fixture, run headless, print the result
npm run e2e -- --headed          # the same, with the browser on screen
npm run e2e -- --ui              # Playwright's UI mode: pick a check, step through it, see each action
npm run e2e -- --debug           # the Playwright inspector, paused at the first action
npm run e2e -- 5-channel         # only the spec files whose name has this in it
npm run e2e -- -g "CLN ->"       # only the checks whose title matches ("Node change", "One node")
npm run e2e -- --no-build        # reuse the frontend/ and backend/ already built
npm run e2e -- --fresh           # discard the suite's fixture first
npm run e2e -- --stop cln        # stop a node once the fixture is up, to see how a failure is reported
```

Anything else after `--` goes to Playwright. It needs Docker and Google Chrome: the suite drives
the installed Chrome, as Karma does, and downloads no browser.

**What runs.** Six tables. A column is a pair of nodes, a route, one node or one check of RTL;
a row is a step. The pairs of one implementation are `alice` to `bob`, `cln` to `cln2` and
`eclair` to `eclair2`; the mixed pairs use `alice`, `cln` and `eclair`.

| Table | Columns | Steps |
|---|---|---|
| Channel and payment | LND→LND, CLN→CLN, Eclair→Eclair, LND↔CLN, LND↔Eclair, CLN↔Eclair | pick the node, connect the peer, open a channel, see it active, create an invoice on the receiver, pay it, see it paid, see it received, close the channel; from LND, see it in the Closed tab |
| Channel management | LND→LND, CLN→CLN, Eclair→Eclair | open a private channel at a chosen fee rate, see it pending, see it active and private, change its fee policy and see the new one; on LND, back up the channels and verify the backup; force close (LND and Eclair) or close (Core Lightning, which RTL cannot force close); see it closing |
| Routed payment | `alice`→`bob`→`carol`, `cln2`→`cln`→`alice`, `eclair2`→`eclair`→`alice` | open the two channels, find the route with Query Routes, find the receiver with Graph Lookup, pay an invoice through the middle node, see the forward and its peers on the middle node, see it in the routing report and the payment in the payer's report, sign a message and verify it (LND, Core Lightning), see the channels counted on the Network page (LND), close the two channels |
| One node | LND, CLN, Eclair | the dashboard shows the node's info, a new on-chain address, a created invoice, the invoice looked up by its hash (LND); the on-chain balance is the node's own figure, funds sent to an address of the node, the funds listed once mined; an invoice of a node no payment can reach shows why it failed; the fee rates page (Core Lightning) |
| Offers | Core Lightning (`cln`→`cln2`), LND 0.22 (`dave`) | Core Lightning: switch offers on, open a channel, create an offer, pay it, see the payment, see the offer used and its invoice paid, close the channel. LND: create an offer, see it listed and open it, disable it and enable it again |
| RTL | ten checks | below |

| RTL check | Steps |
|---|---|
| Authentication | a wrong password is refused, the password logs in, logout returns to the login screen, a page opened while logged out shows the login screen |
| Node change | switch to each of the eight nodes from the node dropdown, and see its dashboard and its public key |
| Settings | change a node setting (on `carol`), see it kept after a reload, change it back |
| Page layout | add a column to the peers table (on `carol`), see the table show it, reset to default |
| Password change | change the password, see the old one refused and the new one log in, change it back |
| Two-factor login | switch 2FA on with a code for the secret RTL shows, see a wrong code refused, log in with the password and a code, switch 2FA off |
| Default node | make `bob` the default, see RTL open on it once restarted, change it back |
| Session end | an hour without activity logs out; a restart of RTL ends the session |
| Lockout | five wrong passwords lock the login, the right password is refused while locked, it logs in once RTL is restarted |
| Default password | a login with the default password opens the password change and nothing else, changing it opens RTL, the new password logs in |

Everything happens through the screens. Only what RTL has no screen for happens outside them,
all of it in `test/e2e/fixture.mjs`:

- mining blocks and funding the wallets, through the nodes' CLIs;
- working out a 2FA code, as an authenticator app would;
- reading the fee rate of the funding transaction from bitcoind's mempool, to see that the
  chosen rate reached the node;
- stopping `bob` and starting it again: LND offers a forced close only for a channel whose
  peer is away;
- restarting RTL: it reads the default node when it starts, and keeps sessions and the login
  lock in memory;
- putting the default password into RTL's config, which is what a new install has;
- moving the browser's clock an hour ahead, instead of waiting for the session to time out.

The login checks run last and put back what they change. After starting a container the suite
waits until its network interface has its address: at that moment Chrome drops every request
in flight (`ERR_NETWORK_CHANGED`), and a screen that was loading then stays half loaded.

**Failures.** A step that fails between nodes of one implementation, in a one-node check or in
a check of RTL itself, is an error: the command exits 1. A step that fails between different
implementations is a warning: it is reported with the message RTL showed, and the command still
exits 0, so it never fails CI. The steps after a failed one are "skipped". Where the steps do
not build on each other (what the screens show after a routed payment, the tools of one node)
each runs whatever the one before it did. A `-` is a step the column does not have, because RTL
has no such screen for that implementation or the column does it another way. A fixture that
does not come up is neither an error nor a warning: no test ran, and the command exits 2.

**How it is built.** Each layer knows one thing, and a new check touches the first three.

| File | What it holds |
|---|---|
| `test/e2e/plan.mjs` | What is tested: every table, its columns and its steps, and whether a column's failure is an error or a warning. The specs, `results.json` and the printed tables all come from it |
| `test/e2e/*.spec.mjs` | One file per table, numbered in the order they run. A file declares one Playwright test per column and runs the column's steps in order |
| `test/e2e/screens.mjs` | How a step is done on RTL's screens, written once for the three implementations. The words that differ between them (a label, a tab, a state) are in the table at its top |
| `test/e2e/app.mjs` | The parts of RTL every screen shares: login, the menu, the node dropdown, dialogs, table rows, settings. `step()` is here: it runs one step and records what RTL showed if it fails |
| `test/e2e/channels.mjs` | Opening and closing a channel in one call, for a check that needs a channel without being about one |
| `test/e2e/fixture.mjs` | Everything outside the browser: the compose project, the nodes' CLIs, mining, funding, restarting |
| `test/e2e/define.mjs` | `cases()`, which turns a table of the plan into tests, and `apart()`, for steps that do not build on each other |
| `test/e2e/reporter.mjs` | Turns what Playwright ran into `results.json`: one cell per step and column |
| `.github/scripts/e2e.mjs` | The command: builds, starts the fixture, runs Playwright, collects the backend's coverage, sets the exit code |
| `.github/scripts/coverage.mjs` | Prints the tables from `results.json` |

To add a check:

1. Name it in `plan.mjs`: a step in a table's `steps` (with `only: [...]` if not every column
   has it), a column, or a table. It now shows in the result as "not run".
2. Write what it does on screen as a function in `screens.mjs`, or in `app.mjs` if it is
   about RTL and not a node. Find an element as a user does (label, role, button text) and
   wait for the state it should reach, with a time limit. A word that differs between the
   implementations goes into `words`, so the function stays one.
3. Call it from the table's spec file: `await step(page, steps.<id>, () => screen.<function>(page, ...))`.
   A step the column does not have is skipped by `step()` itself.
4. Run it alone, `npm run e2e -- --no-build <part of the file name>`, and with `--ui` to watch
   it. Anything it needs outside the browser goes into `fixture.mjs` and into the list above.

To read the suite, start with `plan.mjs`, then one spec file next to `screens.mjs`:
`4-channel-payment.spec.mjs` is the shortest path through all of it.

**Its own fixture.** The suite never touches the seeded fixture. `e2e.env` and
`docker-compose.e2e.yml` start the same services as a second compose project, `rtle2e`, with
its own containers, volumes, network (`172.30.1.0/24`) and host ports, so both can be up at
once:

| | Seeded fixture (`rtldev`) | Suite (`rtle2e`) |
|---|---|---|
| RTL | <http://localhost:3000> | <http://localhost:3100/rtl/> |
| LND REST (alice, bob, carol, dave) | 8081 to 8084 | 8181 to 8184 |
| Core Lightning clnrest | 3010 | 3110 |
| Eclair API | 8281 | 8381 |
| bitcoind RPC | 18443 | 18453 |

The suite's project also has a second Core Lightning node, `cln2`, and a second Eclair node,
`eclair2`, which the seeded fixture does not: `docker-compose.e2e.yml` defines them, with no
host port, and adds them to a copy of RTL's config. Its two Eclair nodes announce a new channel
every 5 seconds instead of every minute, so a routed payment does not wait minutes for its
route. All of it takes about 1 GB of memory.

Its RTL is not the released image: a `node:24-alpine` container runs this checkout's `rtl.js`,
`backend/`, `frontend/` and `node_modules/`, mounted read-only, so the suite tests the branch.
It is not seeded. The command funds each node with 1 BTC and the checks make their own channels.
To run a compose command against it, pass both files:

```bash
docker compose --env-file .env --env-file e2e.env ps
docker compose --env-file .env --env-file e2e.env logs rtl
docker compose --env-file .env --env-file e2e.env down -v     # remove it
```

The command leaves the fixture running and reuses it next time, but only after a run that
finished with no failure and no warning. A check that stops half way can leave a channel that
blocks the next open with that peer, or a changed password, so after anything else the next
run discards the volumes and starts again.

**Core Lightning's fee rates.** regtest has no fee estimates, so `lightningd` falls back to
its floor of 253 sat/kw, and the mutual close of a channel it funded then never agrees a fee
with LND or Eclair, which ask for more: the channel stays in `CLOSINGD_SIGEXCHANGE`. The
suite's `cln` and `cln2` therefore get `cln/e2e.conf`, which sets `force-feerates` so that the range it
accepts covers theirs. The seeded fixture is left as it was and has the same limit: close a
channel there from the other side, or by force.

**Results.** Output goes to `rtl-e2e/` in the OS temp folder (`RTL_E2E_OUT` moves it):
`results.json`, an HTML report (`npx playwright show-report <folder>/report`), and for every
check that failed a screenshot and a trace (`npx playwright show-trace <trace.zip>`).
`npm run coverage -- e2e` prints the last result again, and a plain `npm run coverage` prints
it under the unit-test tables. The backend's line, branch and function coverage during the run
is reported as a table of its own, never added to the unit-test figure. The frontend's is not
measured: tracing the browser's coverage back to `src/` needs a build with source maps, and
that build's bundles are not the ones that ship.

**In CI.** The suite has a workflow of its own, `e2e.yml` ("End-to-end"), because it takes far
longer than `checks.yml`. It runs when a pull request is merged into `master`, by hand
(Actions, "End-to-end", "Run workflow", and the branch to test), and once a night. It runs the
same command, writes the tables to the run summary, annotates each warning and error, and
uploads the folder as the `e2e-results` artifact when there is one. GitHub offers "Run
workflow", and starts the nightly run, only once `e2e.yml` is on `master`; until then the
command is run locally.

**The nightly run.** GitHub starts a schedule only from the default branch, and `master`
changes about once per release. So the scheduled run looks up the newest `Release-x.y.z`
branch, by version and not by name (`Release-0.10.0` is newer than `Release-0.9.3`), and tests
that. What follows:

- It takes its steps from `master`'s `e2e.yml` and the suite from the release branch. A change
  to the workflow file reaches the nightly run with the next release; a change to the suite,
  the fixture or `e2e.mjs` reaches it the night it is on the release branch.
- GitHub lists the run under `master` and `master`'s commit. The run summary names the branch
  and the commit that were tested.
- A night is skipped when nothing was pushed to that branch since the previous scheduled run
  that ended in success or failure. The `End-to-end` job then shows as skipped, and a notice
  and the summary say "Not tested tonight", with a link to that previous run. The run itself
  is green, because the lookup worked: the job tells whether the suite ran, not the run's
  tick. What counts is the time of the push, from the repository's activity list, since a
  commit can be pushed days after its date.
- A failed night is not repeated: the next test is after the next push. To test the branch
  again without one, start the workflow by hand.
- A failed scheduled run notifies only the person who last edited the cron line in `e2e.yml`.
- GitHub may start it hours after the time in the cron line.

## Notes and gotchas

**RTL's config.** `rtl/RTL-Config.regtest.json` is the tracked template. RTL rewrites
its config on startup, so an init container copies it into a volume rather than
bind-mounting it — a read-only mount makes RTL exit with `EROFS`, and a writable one
would let RTL modify a version-controlled file. The name is not `RTL-Config.json`
because `.gitignore` matches that bare filename at any depth.

**`lncli` needs `--lnddir=/home/lnd/.lnd`.** `docker compose exec` lands as root,
whose HOME is `/root`, but lnd's datadir is `/home/lnd/.lnd`. `bin/ln-cli` handles this.

**Changing bitcoind credentials.** `docker-compose.yml` carries an `-rpcauth` hash for
the `BITCOIN_RPC_USER` / `BITCOIN_RPC_PASSWORD` in `.env`. Changing them there is not
enough; regenerate the hash:

```bash
python3 - <<'EOF'
import hmac, hashlib
user, password, salt = "rtldev", "rtldev", "8a1f2c3d4e5b6a7c8d9e0f1a2b3c4d5e"
print(f"{user}:{salt}${hmac.new(salt.encode(), password.encode(), hashlib.sha256).hexdigest()}")
EOF
```

In `docker-compose.yml` the `$` must be written `$$` to escape Compose interpolation.

**Payments right after channel open will fail.** The channel graph, including each
channel's routing policy, has to reach alice before she can route to carol. Seeing the
channels in `describegraph` is not enough: the policy updates can arrive later. The seed
waits until `lncli alice queryroutes` finds a route; anything you script yourself should
wait the same way.

**The Lightning nodes have fixed addresses.** Nodes remember their peers by IP, and
`docker compose down` removes the network, so with Docker-assigned addresses the next `up`
reshuffled them and every node dialled a stale one: channels stayed inactive, and alice's log
filled with `chacha20poly1305: message authentication failed`. `docker-compose.yml` therefore
pins alice, bob, carol, cln and eclair to `172.30.0.11`–`.15`, dave to `.17` (and the Loop harness's `loopserver` to `.16`) on a `172.30.0.0/24` network;
other containers get addresses from `.128` up. If that subnet clashes with another network on
your machine, change it in one place (`networks:` at the top) and keep the node addresses
inside it. Volumes seeded before this change still hold the old addresses: reconnect once
by hostname (`bin/ln-cli alice connect <bob-pubkey>@bob:9735`, and so on) or reset with
`down -v`.

**Mining needs `-rpcwallet=rtldev`.** Two wallets are loaded — `rtldev`, which holds the
mined coins, and `eclair`, which the eclair node drives — so bitcoind refuses to guess
which one a wallet command means. A bare `bin/b-cli -generate 6` fails with
`error code: -19  Multiple wallets are loaded`. The trap is that piping the call into
anything takes the error with it, leaving what looks like a successful mine that produced
no blocks; the symptom shows up later as a channel that will not confirm.

```bash
ADDR=$(bin/b-cli -rpcwallet=rtldev getnewaddress)
bin/b-cli -rpcwallet=rtldev generatetoaddress 6 "$ADDR"
```

**An idle network reports itself out of sync.** LND decides it is out of sync from the
age of the chain tip, not from its height, so `synced_to_chain` turns false once the last
block is a few hours old even though the node matches bitcoind exactly — RTL's home page
then shows a red "Not Synced to Chain". A fixture left running overnight always looks like
this in the morning. Mine one block and it clears. Real chains never trip it, because
blocks keep arriving.

**Core Lightning auth uses a rune.** RTL talks to `cln` over clnrest and authenticates
with a rune, not a macaroon. `cln/create-rune.sh` — run from the `cln` healthcheck —
creates a master rune once the RPC is up and writes it as `LIGHTNING_RUNE="…"` to
`rtl.rune` in the shared `cln_data` volume; RTL reads it via the `runePath` in its config.
The healthcheck reports unhealthy until that file exists, so RTL (which waits on
`service_healthy`) starts only once the rune is ready. Because it runs on every
healthcheck tick (idempotent), a transient RPC-startup race just retries and self-heals
rather than wedging the stack. `--clnrest-host=0.0.0.0` is required for RTL (another
container) to reach clnrest; the default `127.0.0.1` would only be reachable from inside
the node.

**Eclair has no wallet of its own.** It drives a bitcoind wallet over RPC. The
`eclair-wallet-init` service creates a dedicated `eclair` wallet before the node starts;
without it eclair would attach to "the default loaded wallet" — the `rtldev` mining
wallet — and report the miner's balance as its own. RTL authenticates to eclair with
`lnApiPassword` (HTTP basic auth), no file mount needed. Eclair also confirms channels
at 8 blocks (`channel.min-depth-blocks`), not 6 — the seed mines accordingly. And its
`bitcoind.zmqblock` must point at a `zmqpubhashblock` endpoint — wired to the rawblock
one LND uses, eclair never sees new blocks and channels never confirm.

## Not included

BTCPay Server itself (postgres + nbxplorer + btcpayserver). The `sso` profile
reproduces the entry path BTCPay uses to reach RTL without running BTCPay — see
[BTCPay SSO harness](#btcpay-sso-harness) for what that covers and what it does not.

Aperture, the L402 proxy in front of a production Loop server. The `loop` profile connects
`loopd` to the regtest Loop server directly — see [Loop harness](#loop-harness).
