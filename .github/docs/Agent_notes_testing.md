# Testing — notes for AI coding agents

`CLAUDE.md` says which check to run after which change. This file has the detail: read the
section for the harness or suite you are about to use.

## BTCPay Server SSO harness

The fixture also carries a **BTCPay Server SSO harness** behind a compose profile
(`docker compose --profile sso up -d`). BTCPay bundles RTL and reaches it over a path the
standalone login never exercises: a rotating cookie file, an unregistered
`/rtl/api/authenticate/cookie` URL that is not a route at all and falls through to the
catch-all in `server/utils/app.ts`, and a reverse proxy serving it under `/rtl`. Run
`docker/scripts/verify-sso.sh` (17 assertions, exits non-zero) after touching
authentication, CSRF or static serving — none of that path is covered by logging into the
fixture's own RTL. `express.static` is mounted with `index: false` so that `GET /rtl/`,
like every deep link, reaches the catch-all that mints `XSRF-TOKEN`; before that a client
entering at `/rtl/` got a 403 on its first POST (issue #1710), and
`test/backend/csrf-landing-page.test.mjs` guards it.

## Loop harness

A **Loop harness** sits behind a second profile (`docker compose --profile loop up -d`): a
regtest Loop server on `bob`, `loopd` on `alice`, and a second RTL on port 3002 with Loop
enabled. Run `docker/scripts/verify-loop.sh` (23 assertions, exits non-zero) after touching
`server/controllers/shared/loop.ts` or `setSwapServerOptions`; it takes a Loop Out and a
Loop In to `SUCCESS` through RTL's API, and switches Easy Autoloop on and off.

## End-to-end suite

**`npm run e2e` is the end-to-end suite** (`test/e2e/`, run by `.github/scripts/e2e.mjs`):
Playwright drives RTL's screens in the installed Chrome against real nodes, in six tables: a
channel and a payment between two nodes of each implementation and between LND, Core Lightning
and Eclair in both directions; channel management (a private channel at a chosen fee rate, the
fee policy, a backup, a forced close); a payment routed through a middle node, with the routing
and report screens; one node's screens (dashboard, address, invoice, on-chain send, a payment
that fails); offers on Core Lightning and on LND 0.22; and ten checks of RTL itself, from login
and node change to the lockout and the default password. It builds this checkout and tests that
build, and takes about 15 minutes. It is not part of `npm run test`, which needs no Docker,
nor of `checks.yml`: the `End-to-end` workflow (`e2e.yml`) runs it when a PR is merged into
`master`, when started by hand, and once a night on the newest `Release-x.y.z` branch. So run
it locally after a change to one of those screens.
`docker/README.md` § "End-to-end suite" has the options, how the suite is built and how to add
a check. What is easy to get wrong:

- **It has its own copy of the fixture**, the compose project `rtle2e` (`docker/e2e.env` and
  `docker/docker-compose.e2e.yml`, RTL on port 3100), with a second Core Lightning and Eclair
  node that the seeded fixture does not have. Never point it at the seeded `rtldev` project:
  the checks open and close channels, and the seed's state is fixed for screenshots.
- **A failure between different implementations is a warning, not an error**: the command
  exits 0 and the job stays green, because such a pair can fail for reasons outside RTL. A
  failure between nodes of one implementation, in a one-node check or in a check of RTL
  itself exits 1. A fixture that does not come up exits 2. Do not turn a warning into a
  failure, and do not make an error pass by retrying.
- **The nightly run takes its steps from `master`'s `e2e.yml` and the suite from the newest
  `Release-x.y.z` branch.** GitHub starts a schedule only from the default branch, so a
  change to `e2e.yml` reaches the nightly run with the next release, and a change to the suite
  the night it lands on the release branch. GitHub lists the run under `master`'s commit; its
  summary names the branch and commit that were tested. A night with nothing pushed to that
  branch since the previous scheduled run is not tested: the `End-to-end` job is skipped and
  the summary says so, in a run that is still green. A failed scheduled run notifies only the
  person who last edited the cron line.
- **The tables, their columns and their steps are listed once, in `test/e2e/plan.mjs`.** The
  specs, the result file and the tables `coverage.mjs` prints all come from it, so a new step,
  column or table goes there first; a step only some implementations have a screen for takes
  `only: [...]`.
- **The spec files run in the order of their names, and `7-rtl-login` is last on purpose**: it
  changes the password, restarts RTL and locks the login, and a check there that stops half
  way leaves a login no later test could use.
- **Find an element as a user does** (label, role, button text, a name the Karma specs use)
  and wait for a state with a time limit. No fixed sleeps, no open-ended retries. What is done
  outside the browser (mining, funding, stopping a peer, restarting RTL) is in
  `test/e2e/fixture.mjs` and listed in `docker/README.md`; add to both when a check needs more.
  Start or restart a container only with the functions there: they wait for its network
  interface, without which Chrome drops the requests in flight a second or two later.

## Backend tests and coverage

- The backend tests need no frontend build: `csrf-landing-page.test.mjs`, the one that requests
  the page, copies the two files it asks for from `src/` when `frontend/` has no build.
- **`npm run coverage` runs the same tests as `npm run test`, with coverage**
  (`.github/scripts/coverage.mjs`; `-- backend` or `-- frontend` runs one side). It prints lines,
  branches and functions per folder, the source files no test loads (they are missing from the
  totals, not counted as zero), and a one-line total. Its reports go to the OS temp folder,
  never to `coverage/`. The `coverage` job in `checks.yml` runs it on Node 24 and writes the
  tables to the run summary. It reports and never fails a PR on a percentage. It also prints
  the result of the last `npm run e2e`, which it only reads (`-- e2e` prints that alone).
