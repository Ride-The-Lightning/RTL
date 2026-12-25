# RTL — notes for AI coding agents

RTL (Ride The Lightning) is a device-agnostic web UI for Lightning node operations:
an Angular single-page frontend plus a Node/Express backend, both TypeScript.

`CONTRIBUTING.md` is the process document — how to install, run the dev servers, package a
build, open a PR, add a library, and handle Dependabot. **Read it first.** This file covers
only the things that are easy to get wrong and aren't obvious from the tree.

## Read these first for some tasks

| Before you | Read |
|---|---|
| open, update, rebase, review or merge a PR | `.github/docs/Agent_notes_pull_requests.md` |
| touch authentication, CSRF, static serving, Loop or the end-to-end suite | `.github/docs/Agent_notes_testing.md` |
| build, package or sign a release | `CONTRIBUTING.md` § "Release" |

## Source vs. generated — read this before editing anything

| Directory   | What it is                        | Edit it? |
|-------------|-----------------------------------|----------|
| `src/`      | Angular frontend source           | yes      |
| `server/`   | Express backend source            | yes      |
| `frontend/` | Built AOT bundle, **git-ignored** | never; build it |
| `backend/`  | Compiled `server/` output, **git-ignored** | never; build it |

`frontend/` and `backend/` are build output and, since 0.16.0, **not in the repository**.
`rtl.js` loads `backend/` and serves `frontend/`, so a fresh checkout does not run until both
are built, and `node rtl` says so and exits.

```bash
npm run buildbackend     # tsc: server/ -> backend/
npm run buildfrontend    # ng build --configuration production: src/ -> frontend/
```

Never commit either folder. Both are in `.gitignore`, and `npm run check` and the `build` job
of `checks.yml` fail a branch that adds them back (`git add -f`).

**In someone else's PR, read the file list first.** Do not merge one that carries `frontend/`
or `backend/`, and ask for unrelated changes under `.github/workflows/` to be removed before a
maintainer approves its CI run.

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
- **`npm run lint` and `npm run test` must both be green before a PR.** CI on an open PR runs
  only after a maintainer approves it, so until then running both locally is the only check.
- **Before opening a PR, read the diff against `.github/docs/Code_guidelines.md` and run
  `npm run check`** as well as lint and test. It compares the branch with the newest
  `Release-x.y.z` branch and prints problems, which fail it, and warnings, which do not. Fix
  each warning or explain it in the PR body. The guidelines a script cannot see (guarding node
  data, keeping models current, the same change in the other two implementations) still need
  reading for.
- **A PR whose visible change is obvious at a glance needs before and after screenshots,
  posted on the PR**, taken on the docker fixture and never committed. When the only
  difference is a value, or nothing is visible, say so under Testing in the PR body instead.
- **`npm run coverage` runs the same tests as `npm run test`, with coverage.** Its reports go
  to the OS temp folder, never to `coverage/`.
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
  Link the PR and any issue, and state the root cause briefly.
- **The PR number gets into the entry one way.** Commit the entry with `#TBD` in place of the
  number. Once the PR exists, read its number, amend that commit to replace `#TBD` with it,
  and force-push the branch. Do not add a commit for it.
- **A PR does not edit the test coverage line under `## Code Health`.** It is one line per
  release, updated once, just before the release branch merges into `master`
  (`CONTRIBUTING.md` § "Release"); a PR that edits it conflicts with every other open PR. What
  a PR does to coverage shows in the summary of its CI run.
- **If a release ships while your PR is open, do not retarget the branch as it is.** Replay
  only your own commits onto the new release branch; the pull request notes have the command.
- Release notes are for people running RTL. A change only maintainers notice (process docs,
  review guidelines) gets one line at most; a repository setting or a fix to an earlier
  entry gets none.

## Testing

- `docker/` is a self-contained regtest fixture — bitcoind, four LND nodes (one on 0.22.0
  with BOLT 12 offers), Core Lightning and Eclair, wired to RTL — for end-to-end testing across all three implementations. See
  `docker/README.md`, or the `rtl-docker-fixture` skill in `.claude/skills/`. It is dev-only;
  every credential in it is throwaway.
- **After touching authentication, CSRF or static serving, run `docker/scripts/verify-sso.sh`**
  (`docker compose --profile sso up -d` first). Logging into the fixture's own RTL covers none
  of that path.
- **After touching `server/controllers/shared/loop.ts` or `setSwapServerOptions`, run
  `docker/scripts/verify-loop.sh`** (`docker compose --profile loop up -d` first).
- **`npm run e2e` is the end-to-end suite** (`test/e2e/`): Playwright drives RTL's screens
  against real nodes. It takes about 15 minutes and is not part of `npm run test` or of PR CI,
  so run it locally after a change to a screen it covers. It has its own compose project,
  `rtle2e`; never point it at the seeded `rtldev` project. Read the testing notes before
  changing the suite or acting on its result.
- **A bug fix carries a regression test that fails without the fix**, and a feature carries
  tests of what it adds. When the same fix goes into more than one implementation, each one
  gets its test. `server/` is tested in `test/backend/`, `src/` in a spec beside the file. A PR
  with no test says why none applies. `npm run check` warns about a bug fix without one.
- Backend regression tests live in `test/backend/` (plain `node:test`, run against the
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
