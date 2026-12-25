---
name: rtl-docker-fixture
description: Run the docker/ regtest fixture (LND, Core Lightning, Eclair, RTL) to test RTL against real nodes. Use to test a branch end-to-end, seed channels and payments, drive RTL's API, screenshot live data, or reproduce a disconnected peer.
---

# Regtest fixture in `docker/`

LND `alice → bob → carol`, `dave` (LND 0.22.0, BOLT 12 offers), `cln`, `eclair`, bitcoind, and RTL
wired to all six nodes. Dev only; every credential is throwaway.

`docker/README.md` has the details but is long: list its headings with `grep -n '^##'` and read
only the section you need.

## Run it

From `docker/`. Send long output to a file and read it only on failure. `q` does not outlive the
shell, so define it again in each command that uses it:

```bash
q() { "$@" > /tmp/rtl-fixture.log 2>&1 && echo ok || { echo "FAILED: $*"; tail -40 /tmp/rtl-fixture.log; false; }; }
q docker compose up -d && q ./scripts/seed.sh
```

RTL is on <http://localhost:3000>, password `rtldev`. The seed is fixed (README § "What the seed
creates"; never add randomness) and refuses to run twice. Reset with `q docker compose down -v`,
then the line above.

```bash
bin/ln-cli alice getinfo      # any LND node; also bin/b-cli, bin/e-cli
docker compose exec -T cln lightning-cli --network=regtest getinfo
docker compose logs --tail 50 rtl      # never -f: it does not return
```

Pipe large JSON (`listchannels`, `describegraph`) through `jq` for the fields you need.

## Test a branch

```bash
q docker build -t rtl:pr ..
export RTL_IMAGE=rtl:pr      # on every later `up` too, or it goes back to the published image
q docker compose up -d
docker compose exec -T rtl grep -rl '<new string>' /RTL/backend /RTL/frontend   # -l: bundle lines are huge
```

| Changed | Run |
|---|---|
| Authentication, CSRF, static serving | `q docker compose --profile sso up -d && q ./scripts/verify-sso.sh` |
| Loop controller, routes, swap options | `q docker compose --profile loop up -d && q ./scripts/verify-loop.sh` (RTL on port 3002; moves funds, so reseed before screenshots) |
| A screen the end-to-end suite covers | `npm run e2e -- --no-build <part of a spec file's name>` from the repo root, for one table (leave out `--no-build` the first time and after a change). It has its own compose project; see README § "End-to-end suite" |

## Gotchas

- **Mining needs the wallet named**, or it fails with error -19, which a pipe hides:
  `bin/b-cli -rpcwallet=rtldev generatetoaddress 6 "$(bin/b-cli -rpcwallet=rtldev getnewaddress)"`.
  Eclair channels need 8 blocks, not 6.
- **"Not Synced to Chain" on an idle fixture** is only an old chain tip. Mine one block.
- **A payment right after a channel opens fails** until `queryroutes` finds a route. Wait for that.
- **Offers on LND work only on `dave`**, which can receive but not pay. Pay from `cln`:
  `fetchinvoice <lno1…>`, then `pay <lni1…>`.
- **Disconnected CLN channel** (`peer_connected` states): `docker compose stop alice` flips it
  within about 1s; `docker compose start alice` restores it. Do not run `docker compose up -d rtl`
  in between: it restarts stopped dependencies and reconnects the peer.

## Drive RTL's API

The host often cannot reach the container network, so run a Node script inside it:
`docker compose exec -T rtl node < script.js`. Print only the fields you check.

- Paths are `/rtl/api/...`.
- Log in with the CSRF handshake: `GET /` for the `XSRF-TOKEN`, echoed as an `x-xsrf-token` header,
  and the password **SHA256-hashed**.
- Call `/rtl/api/cln/getinfo` before the CLN channel endpoints: it sets up the session's rune, and
  without it `listPeerChannels` answers 401.
- Check the API separately from the screen: a template can crash while the API returns correct data.

## Screenshots

- Capture every screen the task needs in one script run, at one window size, into `local/<topic>/`.
- Do not open each PNG. Have the script compare a capture with the previous one of that screen:
  identical bytes mean nothing changed. Open only the ones that differ, cropped to the element
  (`locator.screenshot()`) when one element is the point.
