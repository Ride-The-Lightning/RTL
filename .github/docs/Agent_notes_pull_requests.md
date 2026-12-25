# Pull requests — notes for AI coding agents

`CLAUDE.md` has the rules every change needs. Read this before opening, updating, rebasing,
reviewing or merging a pull request.

## Before opening one

- **Before opening a PR, read the diff against `.github/docs/Code_guidelines.md` and run
  `npm run check`** as well as lint and test. It compares the branch with the newest
  `Release-x.y.z` branch (pass another as `npm run check -- <branch>`) and prints problems,
  which fail it (no release note, a new `eslint-disable`, an inexact dependency version,
  `frontend/` or `backend/` added to a commit, a workflow action not pinned to a commit, a
  version that differs between `package.json`, `package-lock.json` and the frontend's
  `VERSION`, lint errors in the changed files), and warnings, which do not: patterns on the
  added lines that usually break a guideline (`.github/scripts/eslint.changed.config.js`),
  and a bug fix that changes no test or tests fewer implementations than it fixes. Fix each warning or explain it in the PR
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

## CI on an open PR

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
- The `build` job of `checks.yml` is the only production build CI runs on a PR.

## If a release ships while your PR is open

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

## Reviewing or merging someone else's PR

Up to 0.15.18 `frontend/` and `backend/` were committed and every PR rebuilt them; since 0.16.0
a PR carries source only.

**Do not merge a PR that carries `frontend/` or `backend/`.** `main.*.js` is ~3 MB of minified
code that GitHub collapses, so it cannot be reviewed by reading the diff: a PR whose `src/`
change is one harmless line could carry anything at all in it. Ask for the folders to be taken
out (`git rm -r --cached frontend backend`). CI fails such a PR, but it runs only after a
maintainer approves it, so read the file list first.

**Stop on workflow changes in an external PR.** A fix has no reason to touch
`.github/workflows/`. Every workflow run on an outside contributor's PR waits for a maintainer
to approve it, and one approval runs every workflow the PR triggers, including one it adds.
Ask for unrelated workflow changes to be removed before approving the PR's CI run, even a
harmless-looking one such as a helper for running checks on the contributor's fork.
`CONTRIBUTING.md` § "Code Review" has the full list.
