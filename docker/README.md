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
bitcoind (Bitcoin Core 31.1) and Eclair (0.14.2) are **built locally** from their projects'
official release artifacts, because no maintained multi-arch image of a current release exists:
Polar stopped at bitcoind 30.0 and Eclair 0.13.1, and `acinq/eclair` is amd64-only with no
current versioned tag. Eclair 0.14.1+ needs Bitcoin Core 31. Everything is multi-arch
(amd64 + arm64), so this works on Apple Silicon.

| Image | Built from | Pinned by |
|---|---|---|
| `docker/bitcoind/` | `bitcoin-31.1-{x86_64,aarch64}-linux-gnu.tar.gz` from bitcoincore.org on `debian:bookworm-slim` | SHA-256 per architecture, from the release's `SHA256SUMS` |
| `docker/eclair/` | `eclair-node-0.14.2-3dd8d2d-bin.zip` from ACINQ's GitHub release on `eclipse-temurin:21-jre-noble` | SHA-256 from the release's `SHA256SUMS.asc` |

The build fails if a download does not match its hash. To bump either one, verify the new
release's signatures first (each Dockerfile says how), then update the version and hashes.
The first `docker compose up` builds both images (a minute or two); later runs reuse them.
After changing a Dockerfile, rebuild with `docker compose build bitcoind eclair`.

**The LND nodes deliberately run three different versions**, so that version-gated UI can be
checked against a node on either side of a gate without editing the fixture:

| Node    | LND version    |
|---------|----------------|
| `alice` | `v0.21.2-beta` |
| `bob`   | `v0.20.3-beta` |
| `carol` | `v0.21.2-beta` |
| `dave`  | `v0.22.0-beta` |

`bob` is the one held back because it is the routing middle node, so every forwarded payment in
the fixture crosses a version boundary. LND comes from `lightninglabs/lnd` rather than Polar
because Polar publishes nothing newer than `0.20.0-beta`; that image's entrypoint is already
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
