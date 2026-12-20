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
| `frontend/` | Built AOT bundle, **committed**   | never by hand |
| `backend/`  | Compiled `server/` output, **committed** | never by hand |

`frontend/` and `backend/` look like ignorable build artifacts, but they are tracked in git
and are expected to stay in sync with the sources. So a code change is a two-step edit:
change `src/`/`server/`, then rebuild and commit the regenerated output in the same PR.

```bash
npm run buildbackend     # tsc: server/ -> backend/
npm run buildfrontend    # ng build --configuration production: src/ -> frontend/
```

`backend/` is a plain `tsc` transpile of `server/`, so it changes only when `server/` does —
a dependency bump alone won't move it. `frontend/` is a bundle, so it also carries the app
version and any bundled dependency.

Forgetting to commit `backend/` passes every test, because the tests, the Docker image and CI
all compile `server/` afresh, while a git install runs the committed copy (#1745 shipped that
way). `checks.yml` therefore builds each into an empty directory (`backend/` and `frontend/`,
the latter with the production build, on Node 24) and fails if anything differs from the
commit. Both builds are deterministic: a Linux build reproduces one made on macOS byte for byte.
To check before pushing:
`rm -rf backend frontend && npm run buildbackend && npm run buildfrontend && git status --short -- backend/ frontend/`
(empty when in sync). When checking what earlier PRs committed, use `git show --stat <sha>` with
no path filter.

**Never merge a contributor's `frontend/` or `backend/` as submitted — regenerate them.**
Committed build output is the one part of an external PR that cannot be reviewed by reading
the diff: `main.*.js` is ~3 MB of minified code that GitHub collapses, so a PR whose `src/`
change is one harmless line could carry anything at all in the bundle. When reviewing an
external PR, rebuild both artifacts from the PR's sources on the current release branch,
discard the contributor's copies, and commit your own. If you want evidence rather than
trust, a token-level diff of the two bundles (split on `;` and `,`, then `diff`) shows
exactly what the source change added — for a one-attribute template change it should be a
couple of strings and nothing else; `runtime.*.js` may differ only in minifier variable names.
PR CI now fails when the committed bundle isn't the build of the PR's `src/`, which catches a
tampered or stale bundle, but it runs only after a maintainer approves it, so keep regenerating.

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
  lint errors in the changed files), and warnings, which do not: patterns on the added
  lines that usually break a guideline (`.github/scripts/eslint.changed.config.js`), and
  `server/` or `src/` changed without `backend/` or `frontend/` (the `artifacts` job decides
  that exactly). Fix each warning or explain it in the PR body. PR CI runs the same check as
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
- If lint reports hundreds of template "Parsing error" failures, look for a stale
  **`coverage/`** directory (git-ignored Karma output). The template linter walks its HTML
  report. Delete it and re-run.
- The repo README is at **`.github/README.md`** — there is none at the root.

## Branches and releases

- **PRs target the current `Release-x.y.z` branch, not `master`.** Because release branches
  merge into `master` by *rebase*, a `Fixes #N` reference never auto-closes its issue (GitHub
  only does that for the default branch) — close it manually after the merge.
- **Every PR adds its own release-note entry**, in the same PR as the change:
  `release-notes/Release-notes-<x.y.z>.md`, under `## Bug Fixes`, `## Enhancements`,
  `## Code Health`, `## Dependencies` or `## Developer Tooling`. Create the file if it doesn't exist yet.
  Link the PR and any issue, and state the root cause briefly. Because the PR number isn't
  known until the PR exists, commit the entry with `#TBD` and follow up with a
  `Fill in PR number in release note (#N)` commit.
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

Backend regression tests live in `test/backend/` (plain `node:test`, run against the
compiled `backend/`). `npm run test` compiles the backend, then runs them
(`npm run testbackend`) before the frontend Karma/Jasmine specs, so they never test stale
code. For backend changes, also verify against the fixture and say so in the PR.

## Conventions

- **Be conservative about dependencies.** This is security-sensitive software. Prefer what's
  already there, and raise an issue before adding anything. Never run `npm audit fix` — it
  reaches for breaking major bumps. Dependabot PRs are batched, not merged individually; see
  `CONTRIBUTING.md`.
- Match the surrounding code's style, naming and structure. Only fix style in code you're
  already changing.
- `RTL-Config.json` is local runtime config and git-ignored; `Sample-RTL-Config.json` is the
  template, and `RTL.conf` is an alternate config format.
