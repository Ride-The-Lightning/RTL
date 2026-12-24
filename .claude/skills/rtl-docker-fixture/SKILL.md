---
name: rtl-docker-fixture
description: Bring up and use the docker/ regtest fixture (bitcoind + LND alice/bob/carol/dave + Core Lightning + Eclair + RTL) to test RTL end-to-end. Use when testing a branch against real Lightning nodes, seeding channels and payments, driving RTL's API for verification, taking screenshots of live data, or reproducing disconnected-peer states.
---

# Testing against a live network — `docker/` regtest fixture

`docker/` is a self-contained regtest network for developing and testing RTL end-to-end:
`bitcoind` + three LND nodes (**alice → bob → carol**) + **dave**, an LND 0.22.0 node with
BOLT 12 offers on + a **Core Lightning node** (`cln`, with channels to alice and dave) + an
Eclair node + RTL wired to all six. bob sits in the middle so it accrues
forwarding history and RTL's routing screens have data; the CLN node gives RTL's Core
Lightning screens a real backend (it talks to RTL over clnrest with rune auth). LND comes from
`lightninglabs/lnd`, CLN from `elementsproject/lightningd`; bitcoind (32.1) and Eclair (0.14.10)
are built locally from official release artifacts, checked against pinned SHA-256s
(`docker/bitcoind/`, `docker/eclair/`). All multi-arch, so it works on Apple Silicon.
**Dev only; every credential is throwaway.**
Full details in `docker/README.md`.

Bring it up (from `docker/`, needs Compose v2 — `docker compose`, not `docker-compose`):

```bash
docker compose up -d          # bitcoind, alice, bob, carol, dave, cln, eclair, rtl
./scripts/seed.sh             # fund, connect, open channels, make payments
```

Then open <http://localhost:3000>, password `rtldev`; all six nodes show in the switcher.
Reset to a clean slate: `docker compose down -v && docker compose up -d && ./scripts/seed.sh`.

Helpers and logs:

```bash
bin/b-cli getblockcount              # bitcoin-cli
bin/b-cli -rpcwallet=rtldev generatetoaddress 6 "$ADDR"   # mining needs the wallet named
bin/ln-cli alice getinfo             # lncli (node name required; handles --lnddir)
bin/ln-cli bob fwdinghistory
docker compose logs -f rtl
```

Testing the **BTCPay Server integration** (RTL in single-sign-on mode behind a proxy) —
behind a compose profile, so a plain `up` does not start it:

```bash
docker compose --profile sso up -d
./scripts/verify-sso.sh       # 17 assertions over the whole entry path; non-zero on failure
open "$(bin/sso-url)"         # the link BTCPay renders on its Services page
```

Testing **Loop** (RTL's Services → Loop screens, LND only) against a regtest Loop server —
also behind a profile:

```bash
docker compose --profile loop up -d
./scripts/verify-loop.sh      # 23 assertions incl. a Loop Out and a Loop In to SUCCESS
bin/loop-cli listswaps        # the loop CLI against loopd
```

This adds `loopserver` (on bob), `loopd` (on alice) and `rtl-loop`, a second RTL on
<http://localhost:3002> (password `rtldev`) with Loop enabled for alice. Swaps only move
when blocks are mined, and `verify-loop.sh` moves 500,000 sats out and back in on each run,
so reseed before reproducible screenshots.

Key facts when working with the fixture:

- **Run `scripts/verify-sso.sh` after touching authentication, CSRF or static serving.**
  BTCPay reaches RTL over a path the standalone login never exercises — a rotating cookie
  file, an unregistered `/rtl/api/authenticate/cookie` URL that falls through to the
  catch-all in `server/utils/app.ts`, and a reverse proxy. `express.static` is mounted
  with `index: false` so `GET /rtl/` also reaches the catch-all that mints `XSRF-TOKEN`
  (issue #1710); `test/backend/csrf-landing-page.test.mjs` guards that.
- **Run `scripts/verify-loop.sh` after touching the Loop controller, its routes or the swap
  server options** (`server/controllers/shared/loop.ts`, `setSwapServerOptions`).
- **`scripts/seed.sh` is deterministic but not idempotent.** Every amount is fixed, so a
  fresh run always produces identical state (screenshots differ only by your change) — so
  **do not introduce randomness**. It refuses to run twice against an already-seeded
  network; use the `down -v` reset above to start over.
- Seed creates: 10M sat on-chain per node; channels alice→bob (5M), bob→carol (3M),
  cln→alice (4M), cln→dave (2M) and eclair→bob (3.5M); 5 routed alice→carol payments + 2 direct
  alice→bob + 2 direct eclair→bob; 2 unpaid invoices on carol + 1 on eclair;
  3 offers on dave, two of them paid once by cln;
  carol and dave as MERCHANT, everyone else OPERATOR.
- **BOLT 12 offers on LND: use `dave`** (0.22.0, SQLite, `--protocol.bolt12-offers` and
  `--db.use-native-sql`). LND 0.22.0 only receives, so pay from `cln`: `lightning-cli fetchinvoice
  <lno1…>`, then `pay <lni1…>`. A blinded offer (the default) needs a channel peer, which is why
  cln has a channel to dave. alice, bob and carol answer 404 on the offer routes; a 0.22.0 node
  without the two options answers 400 with a message naming them. `docker/README.md` has the table.
- **`rtl/RTL-Config.regtest.json`** is the tracked config template. RTL rewrites its config
  on startup, so an init container copies it into a volume rather than bind-mounting it
  (a read-only mount → `EROFS`; a writable one would edit a tracked file). It's not named
  `RTL-Config.json` because `.gitignore` matches that bare name at any depth.
- **Payments right after a channel opens fail** until the graph propagates to the sender;
  the seed waits for this and so should anything you script.
- **Mining needs `-rpcwallet=rtldev`.** Two wallets are loaded — `rtldev` for mining and
  `eclair` for the eclair node — so a bare `bin/b-cli -generate 6` fails with
  `error code: -19  Multiple wallets are loaded`. Pipe that call into anything and the
  error goes with it: it reads as a successful mine that produced no blocks, and you are
  left wondering why a channel will not confirm.

  ```bash
  ADDR=$(bin/b-cli -rpcwallet=rtldev getnewaddress)
  bin/b-cli -rpcwallet=rtldev generatetoaddress 6 "$ADDR"
  ```

- **An idle network reports itself out of sync.** LND's `synced_to_chain` turns false once
  the chain tip is a few hours old, even though the node is at the same height as bitcoind,
  and RTL shows a red "Not Synced to Chain" on the home page. Any fixture left running
  overnight shows this the next morning. Mine one block and it clears — there is nothing to
  debug, and it never happens on a real chain because blocks keep arriving.
- **Eclair node** (`eclair`, built from ACINQ's release zip in `docker/eclair/` — the official
  `acinq/eclair` image is amd64-only and Polar stopped at 0.13.1): RTL talks to its HTTP API
  with basic auth (`lnApiPassword`). Eclair has no wallet of its own — `eclair-wallet-init`
  creates a dedicated `eclair` bitcoind wallet before it starts, else it grabs the mining
  wallet. Its channels confirm at 8 blocks (`channel.min-depth-blocks`), not 6. Helper: `bin/e-cli <eclair-cli args>`.

## The end-to-end suite

`npm run e2e` (repo root) drives RTL's screens in a browser against real nodes and prints six
tables, each a step by column matrix or list: channel and payment between each pair of
implementations, channel management, a routed payment, one node's screens, offers, and RTL
itself (login, node change, settings, page layout, password, 2FA, default node, session end,
lockout, default password). It builds this checkout and runs it in its own compose project,
`rtle2e` (RTL on <http://localhost:3100/rtl/>), so it never touches the seeded `rtldev` network
and both can be up together. Only that project has `cln2` and `eclair2`, a second node of each
for the same-implementation pairs. Reach it with
`docker compose --env-file .env --env-file e2e.env <command>` from `docker/`. A failure between
different implementations is a warning (exit 0); between nodes of one implementation, on one
node or in RTL itself it is an error (exit 1); a fixture that does not start is exit 2. A full
run takes about 15 minutes; `npm run e2e -- --no-build <part of a spec file's name>` runs
one table. `docker/README.md` § "End-to-end suite" has the options (`--headed`, `--ui`, `-g`,
`--fresh`, `--stop <service>`), how the suite is built and how to add a check.

## Testing an unreleased branch against the fixture

The `rtl` service defaults to a published image but is overridable — build your branch and
point the fixture at it:

```bash
docker build -t rtl:pr .      # from repo root (RTL/)
cd docker && RTL_IMAGE=rtl:pr docker compose up -d
```

To confirm your change is actually running, grep inside the container: compiled backend at
`/RTL/backend/...`, built frontend bundle at `/RTL/frontend/*.js`.

- **Reproduce a disconnected CLN channel** (to exercise `peer_connected` states): the `cln`
  node has a channel to alice, so `docker compose stop alice` flips it to disconnected within
  ~1s. Gotcha: **`docker compose up -d rtl` restarts stopped dependencies** (rtl `depends_on`
  them), silently reconnecting the peer — don't re-run `up` on rtl mid-test. Restore with
  `docker compose start alice`.
- **Driving RTL's API for verification** (host→container network is often blocked; run a Node
  script via `docker compose exec -T rtl node < script.js`): the base href is `/rtl`, so all
  API paths are `/rtl/api/...`; auth needs the CSRF handshake (`GET /` for the `XSRF-TOKEN`,
  echoed as an `x-xsrf-token` header) and a **SHA256-hashed** password; and you must call
  `/rtl/api/cln/getinfo` before CLN channel endpoints (it initializes the session's rune auth,
  else `listPeerChannels` 401s). Prefer verifying the data layer (API) separately from frontend
  rendering — a template can crash mid-render while the API returns correct data.
