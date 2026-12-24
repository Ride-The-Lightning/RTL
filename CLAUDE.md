# RTL — notes for AI coding agents

RTL (Ride The Lightning) is a device-agnostic web UI for Lightning node operations:
an Angular single-page frontend plus a Node/Express backend, both TypeScript.

`CONTRIBUTING.md` is the process document — how to install, run the dev servers, package a
build, open a PR, add a library, and handle Dependabot. **Read it first.** This file covers
only the things that are easy to get wrong and aren't obvious from the tree.

## Source vs. generated — read this before editing anything

| Directory   | What it is                        | Edit it? |
|-------------|-----------------------------------|----------|
| `src/`      | Angular frontend source           | yes      |
| `server/`   | Express backend source            | yes      |
| `frontend/` | Built AOT bundle, **git-ignored** | never; build it |
| `backend/`  | Compiled `server/` output, **git-ignored** | never; build it |

`frontend/` and `backend/` are build output and are **not in the repository**. Up to 0.15.18
they were committed and every PR rebuilt them; since 0.16.0 a PR carries source only. `rtl.js`
loads `backend/` and serves `frontend/`, so a fresh checkout does not run until both are
built, and `node rtl` says so and exits.

```bash
npm run buildbackend     # tsc: server/ -> backend/
npm run buildfrontend    # ng build --configuration production: src/ -> frontend/
```

Never commit either folder. Both are in `.gitignore`, and `npm run check` and the `build` job
of `checks.yml` fail a branch that adds them back (`git add -f`). That job is also the only
production build CI runs on a PR.

**Do not merge a PR that carries `frontend/` or `backend/`.** `main.*.js` is ~3 MB of minified
code that GitHub collapses, so it cannot be reviewed by reading the diff: a PR whose `src/`
change is one harmless line could carry anything at all in it. Ask for the folders to be taken
out (`git rm -r --cached frontend backend`). CI fails such a PR, but it runs only after a
maintainer approves it, so read the file list first.

What people install is the **release package**. `ci.yml` ("Release package") builds both
folders from the release's tag, on Node 24 and from a clean install, and attaches
`rtl-release-<tag>.tar.gz` and `.zip` to the GitHub release: `rtl.js`, `package.json`,
`package-lock.json`, `Sample-RTL-Config.json`, `LICENSE`, `frontend/` and `backend/` under one
top-level folder. The Docker image builds from source in the `Dockerfile` and never used the
committed folders. `.github/scripts/package-release.sh` does the whole build: it installs and
builds a clean copy of the checked-out commit in `/tmp/rtl-release-build`, then packs it with
fixed order, owner, permissions and timestamps. The folder is fixed because the frontend build
is reproducible only within one absolute path: `runtime.*.js` comes out different elsewhere
(#1770). The workflow also attaches `SHA256SUMS`, the checksums of the two packages and of
GitHub's two source archives, so each signing maintainer can run the same script at the tag,
check that list against their own build, and only then add their signature of it to
`SHA256SUMS.asc`, the one signature file of a release. `CONTRIBUTING.md` § "Release" has the
steps.

**Stop on workflow changes in an external PR.** A fix has no reason to touch
`.github/workflows/`. Every workflow run on an outside contributor's PR waits for a maintainer
to approve it, and one approval runs every workflow the PR triggers, including one it adds.
Ask for unrelated workflow changes to be removed before approving the PR's CI run, even a
harmless-looking one such as a helper for running checks on the contributor's fork.
`CONTRIBUTING.md` § "Code Review" has the full list.

## The three-implementation pattern

RTL supports three Lightning implementations, and the layout mirrors that everywhere:

```
src/app/{lnd,cln,eclair,shared}/
server/controllers/{lnd,cln,eclair,shared}/
server/routes/{lnd,cln,eclair,shared}/
```

A feature or fix usually touches the matching folder in **each layer** for the
implementations it affects; genuinely cross-cutting logic belongs in `shared/`. When fixing a
bug in one implementation, check whether the same shape exists in the other two — they
frequently do, since the controllers were written in parallel.

## Commands, and where they bite

- **Install with `npm ci --legacy-peer-deps`**, not `npm install`. Plain `npm ci` fails on an
  `ERESOLVE` conflict from `@fortawesome/angular-fontawesome`.
- **`npm run server` only works on Windows** — it sets `NODE_ENV` with `set X=Y&&` syntax. On
  macOS/Linux use `npm run serverUbuntu`.
- **`npm run lint` and `npm run test` must both be green before a PR.** CI on an open PR
  does not start by itself: a push (or opening or reopening the PR) queues `pr-ci.yml`, which
  waits on the `pr-ci` environment until a maintainer (its required reviewers) approves it
  from the PR, usually once the review cycles are done, and then runs the whole of
  `checks.yml`. A newer push, or a close and reopen, cancels the previous run, whether it is
  still waiting or already running after approval, and the new run needs approval again. Two
  things it does not do:
  - It tests the merge of the PR into its base **as GitHub computed it at that push**, not
    at approval. If the base branch has moved since, push again or close and reopen the PR
    before approving; re-running the old run tests the same old merge.
  - Nothing is queued while the PR has a merge conflict, or when its base branch is changed
    without a push (a retarget). Resolve the conflict, or push or close and reopen after a
    retarget, and a new run appears.

  `checks.yml` also runs on merge (`pull_request: closed`; a PR closed without merging is
  skipped) and on tags/releases, and
  `rtlreviewbot` only on a requested review or a comment. So until a maintainer approves the
  PR run, running both locally is the only check.
- **Before opening a PR, read the diff against `.github/docs/Code_guidelines.md` and run
  `npm run check`** as well as lint and test. It compares the branch with the newest
  `Release-x.y.z` branch (pass another as `npm run check -- <branch>`) and prints problems,
  which fail it (no release note, a new `eslint-disable`, an inexact dependency version,
  `frontend/` or `backend/` added to a commit, lint errors in the changed files), and
  warnings, which do not: patterns on the added lines that usually break a guideline
  (`.github/scripts/eslint.changed.config.js`). Fix each warning or explain it in the PR
  body. PR CI runs the same check as
  the `guidelines` job of `checks.yml` (open PRs only, not merges or tags) and annotates the
  findings on the diff. The guidelines a script cannot see (guarding node data, keeping
  models current, the same change in the other two implementations) still need reading for.
- **A PR whose visible change is obvious at a glance needs before and after screenshots,
  posted on the PR**: a new, moved or removed element, a changed label or layout, a different
  colour or state. Take both on the docker fixture: "before" with the release branch's build,
  "after" with the PR's, on the same screen, in the same state and at the same window size. Put
  them under Testing in the PR body, or in a PR comment; do not commit them to the repo. When the
  only difference is a value on an otherwise identical screen (a recalculated total, a corrected
  amount), state the before and after values under Testing instead of posting screenshots; a
  frontend change with nothing visible to show (a request URL, a store effect, a refactor) says
  so there too. `gh` cannot upload images: attach them through GitHub's web editor, or save them and
  ask the PR author to. Fixture data is throwaway; in a screenshot taken against a real node,
  redact pubkeys, channel ids and balances.
- **`npm run coverage` runs the same tests as `npm run test`, with coverage**
  (`.github/scripts/coverage.mjs`; `-- backend` or `-- frontend` runs one side). It prints lines,
  branches and functions per folder, the source files no test loads (they are missing from the
  totals, not counted as zero), and a one-line total. Its reports go to the OS temp folder,
  never to `coverage/`. The `coverage` job in `checks.yml` runs it on Node 24 and writes the
  tables to the run summary. It reports and never fails a PR on a percentage. It also prints
  the result of the last `npm run e2e`, which it only reads (`-- e2e` prints that alone).
- If lint reports hundreds of template "Parsing error" failures, look for a stale
  **`coverage/`** directory (git-ignored Karma output). The template linter walks its HTML
  report. Delete it and re-run.
- The repo README is at **`.github/README.md`** — there is none at the root.

## Branches and releases

- **Make a change on a new branch cut from the current `Release-x.y.z` branch, and open a PR
  that merges it into that release branch, not `master`.** One change per branch: do not add
  it to a branch that already carries another PR. Because release branches
  merge into `master` by *rebase*, a `Fixes #N` reference never auto-closes its issue (GitHub
  only does that for the default branch) — close it manually after the merge.
- **Every PR adds its own release-note entry**, in the same PR as the change:
  `release-notes/Release-notes-<x.y.z>.md`, under `## Bug Fixes`, `## Enhancements`,
  `## Code Health`, `## Dependencies` or `## Developer Tooling`. Create the file if it doesn't exist yet.
  Link the PR and any issue, and state the root cause briefly. Because the PR number isn't
  known until the PR exists, commit the entry with `#TBD`, and once the PR is open put the
  number into that same commit (amend it, or squash a fixup into it when it is not the
  newest) and force-push the branch. Do not add a commit for it.
- **A PR does not edit the test coverage line under `## Code Health`.** It is one line per
  release, updated once, just before the release branch merges into `master`
  (`CONTRIBUTING.md` § "Release"); a PR that edits it conflicts with every other open PR. What
  a PR does to coverage shows in the summary of its CI run.
- **A release ships as a package, not as the repository.** Once the tag exists, the "Release
  package" workflow attaches `rtl-release-<tag>.tar.gz`, `.zip` and a checksum list to the
  GitHub release, and each signing maintainer reproduces the packages and signs the list.
  `CONTRIBUTING.md` § "Release" has the steps.
- Release notes are for people running RTL. A change only maintainers notice (process docs,
  review guidelines) gets one line at most; a repository setting or a fix to an earlier
  entry gets none.

### If a release ships while your PR is open

The rebase-merge rewrites every commit of the release branch to a new hash, and the next
release branch is cut from `master` — so a branch based on the old release branch shares no
recent ancestor with the new one. Retargeting it makes the merge base collapse to before the
release cycle, and GitHub replays the entire cycle into your PR: hundreds of files, and a
`CONFLICTING` state. Replay just your own commits instead:

```bash
git rebase --onto Release-<new> Release-<old> <your-branch>
```

Then confirm `git diff Release-<old>..<old-head>` is identical to
`git diff Release-<new>..<new-head>` before force-pushing. Retargeting *before* the release
branch is merged avoids the problem entirely.

## Testing against real nodes

`docker/` is a self-contained regtest fixture — bitcoind, four LND nodes (one on 0.22.0
with BOLT 12 offers), Core Lightning and Eclair, wired to RTL — for end-to-end testing across all three implementations. See
`docker/README.md`, or the `rtl-docker-fixture` skill in `.claude/skills/`. It is dev-only;
every credential in it is throwaway.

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

A **Loop harness** sits behind a second profile (`docker compose --profile loop up -d`): a
regtest Loop server on `bob`, `loopd` on `alice`, and a second RTL on port 3002 with Loop
enabled. Run `docker/scripts/verify-loop.sh` (23 assertions, exits non-zero) after touching
`server/controllers/shared/loop.ts` or `setSwapServerOptions`; it takes a Loop Out and a
Loop In to `SUCCESS` through RTL's API, and switches Easy Autoloop on and off.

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

Backend regression tests live in `test/backend/` (plain `node:test`, run against the
compiled `backend/`). `npm run test` compiles the backend, then runs them
(`npm run testbackend`) before the frontend Karma/Jasmine specs, so they never test stale
code. They need no frontend build: `csrf-landing-page.test.mjs`, the one that requests the
page, copies the two files it asks for from `src/` when `frontend/` has no build. For backend
changes, also verify against the fixture and say so in the PR.

## Conventions

- **Be conservative about dependencies.** This is security-sensitive software. Prefer what's
  already there, and raise an issue before adding anything. Never run `npm audit fix` — it
  reaches for breaking major bumps. Dependabot PRs are batched, not merged individually; see
  `CONTRIBUTING.md`.
- Match the surrounding code's style, naming and structure. Only fix style in code you're
  already changing.
- `RTL-Config.json` is local runtime config and git-ignored; `Sample-RTL-Config.json` is the
  template, and `RTL.conf` is an alternate config format.
