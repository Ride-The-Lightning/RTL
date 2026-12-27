## Contributing to RTL
Thanks for your interest in contributing to the development of RTL. RTL is a community project and aspires to remain free and open source for the benefit of the community. With that objective in mind, this document provides contribution guidelines which the community can utilize to contribute towards the development and maintenance of this software.

### <a name="how"></a>How Can I Contribute
There are multiple ways you can contribute towards the development and not all of those methods involve coding. Below are a few examples on how meaningful contributions can be made.
* [Bug Report](#bug) - While using RTL, if you notice something is not working correctly create a bug report, by creating an issue.
* [Feature Request](#feature) - While using RTL, if you feel that the software should be changed in certain way to make it for usable and helpful, create a feature request.
* [Testing](#testing) - Testing is one the easiest and most sought after method of contribution. Testing can be done on release branches, so that releases are relatively bug free.
* [Design](#design) - Design inputs can be made based on user enhancement suggestions or novel ideas which you get while using RTL.
* [Code](#code) - Development contributions are made via making coding changes to the software and getting it tested, reviewed and merged.
* [Code Review](#codereview) - Code review contributions are made by reviewing the code changes submitted via PRs to address bugs or feature requests

#### <a name="bug"></a>Bug Report
Bug reports are reports of technical or functional issues with the software. Bug reports help with the removal of defects from the software and improve its quality. Guidelines for submitting a bug report:
* Label the bug with the correct Lightning implementation (LND/Core Lightning/Eclair).
* Add the `Bug` label to the issue
* Provide details of your configuration like Device, Operating system, Bitcoin version, Lightning implementation version, RTL version etc.
* Attempt to explain the scenario in detail, so that the developer can try to replicate the issue at their end.
* If the bug is with the UI, screenshots help. Try to highlight the problem areas by circling with red outline.
* Take care to redact sensitive info from the screenshots like Pubkey or channel IDs etc.
* Be responsive to the developers requesting details on the issues.

#### <a name="feature"></a>Feature Request
Feature Requests are requests raised to add new features to the application. The features requests can range from technical to functional, making the application better for everyone. Guidelines to follow for create a feature request:
* Label the feature request with the correct Lightning implementation (LND/Core Lightning/Eclair).
* Add the `Enhancement Request` label to the issue
* If the feature relates to an existing aspect of the application, indicate clearly which part of the application the feature request relates to. E.g. Transactions page under Lightning menu.
* Provide the justification for the feature request. E.g. Privacy/Security/Usability benefit.
* If the feature request is technical in nature, try to provide the platform detail like OS, Lightning Implementation version etc.
* For new UI features mockups are helpful for the developers.
* Be responsive on the feature requests when developers request details or clarification and also help with the testing of the features requested.

#### <a name="testing"></a>Testing
Testing is the easiest and most effective method to contribute. It helps uncover bugs and improve the quality of software. Best time to test would be pre-release, when the changes are being made to the software for the next release. RTL maintains a release branch for the next planned release and changes are merge to the release branch on a regular basis. The testers can contribute by pulling from the release branch and testing the software. If issues are found during testing, follow the steps described above to raise bug reports to help address the issues.

#### <a name="design"></a>Design
Design suggestions are always welcome and helpful. Design suggestion can range from improving both the aesthetics as well as the UX of the application. We believe improving design and UX of the application is an ongoing journey. User feedback and bugs raised also provide insights into how both can be improved. if you would like to provide design related suggestions or contribute with design inputs, raise issues on the [Design repo of RTL](https://github.com/Ride-The-Lightning/RTL-Design) and follow the guidance provided there.

#### <a name="code"></a>Code
Contributions via code is the most sought after contribution and something we enthusiastically encourage. Follow the below guideline to be able to contribute code to RTL.

##### Pull Code
* Pull the code from the release (current eg Release-0.12.2) branch into your local workspace via github commandline/GUI.

##### Install Dependencies
* Assuming that nodejs (v22.23.5 & above on the 22 line, v24.22.3 & above on the 24 line, or v26.15.1 & above) and npm are already installed on your local machine. Go into your RTL root folder and run `npm ci`. 
* Use `npm ci --legacy-peer-deps` if there is any dependency conflict.
* Sometimes after installation, user receives a message from npm to fix dependency vulnerability by running `npm audit fix`. Please do not follow this step as it can break some of the working RTL code on your machine. We audit and fix these vulnerabilities as soon as possible at our end.
	
##### Node Backend Server for Development
* The RTL server code has been written in typescript and `npm run watchbackend` script can be used to compile and generate their javascript equivalents. Keep the script running to watch for realtime changes and compilation. `watchbackend` and `buildbackend` scripts get the configuration options from tsconfig, read .ts files from the `./server` folder and save the compiled .js and .map files in `./backend` folder.
* To run RTL node server in development mode, open another command window, go to workspace/RTL and excute `npm run server`. This will run the script named `server` defined in package.json. This script sets the node environment as development and starts the server from rtl.js. Nodemon restarts the node application when file changes in the directory are detected.
* This `server` script has been written for windows machine. Please update the script to set the `NODE_ENV=development` according to your machine's OS.
* To check all available scripts for the project, explore the `scripts` section of package.json. 
![](../screenshots/node-server-dev.jpg)

##### Angular Frontend Server for Development
* The last step starts the node server but it cannot detect and update the code written in Angular. We run the angular development server separately while working on the frontend of the project and package the final build once the development is finished. 
* To run the angular development server, go to workspace/RTL and run `npm run start`. It will start the angular server at default '4200' port and serve the application on localhost:4200.
![](../screenshots/angular-server-dev.jpg)
![](../screenshots/localhost-ui-dev.jpg)
	
##### Package Angular Build
* Run `npm run test` script to verify and fix, if needed, automated test cases.
* Execute `npm run lint` to lint the code before final compilation.
* To compile the backend code, `npm run buildbackend` script should be used. It will compile the code written in typescript in `server` folder and create a folder named `backend` with final compiled javascript code.
* The Angular application code needs to be compiled into the output directory named `frontend` at workspace/RTL. It can be done by running `npm run buildfrontend` command in the RTL root.
* Please make sure to remove all linting and other errors thrown by the build command before moving to the next step.
* `backend/` and `frontend/` are build output. Both are in `.gitignore` and are never committed: a pull request carries source only, and each release ships them in a package built from its tag (see [Release](#release)).
* A fresh checkout has neither folder, so build both before running `node rtl` or `npm run server`.
![](../screenshots/angular-build.jpg)
	
##### End-to-End Tests
* `npm run e2e` runs the end-to-end suite. It builds your checkout, starts its own copy of the regtest fixture under `docker/`, and drives RTL's screens in a browser against real nodes: a channel and a payment between two nodes of each implementation and between LND, Core Lightning and Eclair in both directions, channel management (fee rate, fee policy, backup, forced close), a payment routed through a middle node, one node's screens (dashboard, on-chain send, invoices, a payment that fails), offers, and checks of RTL itself (login, node change, settings, page layout, password, 2FA, default node, session end, lockout). It needs Docker and Google Chrome, downloads no browser, and takes about 15 minutes.
* It is separate from `npm run test`, which needs no Docker, and CI does not run it on an open pull request: the `End-to-end` workflow runs when a pull request is merged into `master`, when a maintainer starts it by hand, and once a night on the newest `Release-x.y.z` branch. So run it yourself when your change touches one of those screens, and say so in the pull request. `npm run e2e -- <part of a spec file's name>` runs one table, `-- --headed` shows the browser, and `-- --ui` lets you step through a check; `docker/README.md` lists the other options.
* A step that fails between nodes of one implementation, in a single-node check or in a check of RTL itself, fails the command and the `End-to-end` workflow. A step that fails between different implementations is a warning and fails neither, because such a pair can fail for reasons outside RTL: read the message RTL showed, and say in the pull request whether your change is the cause.
* The nightly run takes its steps from `master`'s copy of `e2e.yml` and the suite from the release branch: a change to the workflow file reaches it with the next release, a change to the suite the night it is merged. GitHub lists the run under `master`'s commit, so its summary names the branch and commit that were tested. A night with nothing pushed to the release branch since the previous scheduled run is not tested: the `End-to-end` job shows as skipped and the summary says "Not tested tonight". A failed scheduled run notifies only the person who last edited the cron line in `e2e.yml`; everyone else finds it under Actions.
* When you add to the suite, name the step in `test/e2e/plan.mjs`, find elements as a user does (label, role, button text) and wait for a state with a time limit. Do not add fixed sleeps. If a screen has no stable handle, add the smallest attribute to the template and list it in the pull request. `docker/README.md` § "End-to-end suite" explains how the suite is built and the steps to add a check.

##### Create a Pull Request
* Create a new branch on the github to push your updated code.
* Commit your updates into the newly created branch.
* A bug fix comes with a regression test that fails without the fix, and a feature with tests of what it adds: `server/` is tested in `test/backend/`, `src/` in a spec beside the file. When the same fix goes into more than one of LND, Core Lightning and Eclair, each gets its test. If no test applies (documentation, a dependency bump, a refactor the existing tests cover), say so in the pull request.
* Before opening the pull request, read your diff against the [coding guidelines](.github/docs/Code_guidelines.md), then run `npm run lint`, `npm run test` and `npm run check`. All three must pass, and every warning from `npm run check` is either fixed or explained in the pull request.
* Create a new pull request once you are satisfied with your updates to be merged into the latest `release` branch with details of your updates and submit it for the review.
* If the change makes a difference a user can see at a glance (a new, moved or removed element, a changed label or layout, a different colour or state), post before and after screenshots on the pull request: the same screen, in the same state, before and after your change. If the only difference is a value on an otherwise identical screen, state the before and after values in the Testing section instead; a frontend change with nothing visible to show says so there too. Redact sensitive info such as pubkeys or channel IDs unless the data comes from the regtest fixture under `docker/`.

##### Coding Guidelines
* [`.github/docs/Code_guidelines.md`](.github/docs/Code_guidelines.md) lists the TypeScript, Angular and library practices this codebase follows. Read it before writing code; reviewers check a PR against [`.github/REVIEW.md`](.github/REVIEW.md).
* `npm run check` compares your branch with the newest `Release-x.y.z` branch (or the one you name: `npm run check -- <branch>`) and lints the files you changed. It prints two lists:
  * **Problems**, which fail the check and must be fixed: a missing release note, a new `eslint-disable`, a dependency version that is not exact, `frontend/` or `backend/` added to a commit, a workflow action that is not pinned to a commit, a version that is not the same in `package.json`, `package-lock.json` and the frontend's `VERSION`, a lint error.
  * **Warnings**, which do not fail it: patterns in the lines you added that usually, but not always, go against the guidelines, such as a subscription without teardown or a route without `isAuthenticated`, and a bug fix that changes no test, or tests fewer implementations than it fixes. Read each one, then fix it or say in the pull request why it stands.
  * Pull request CI runs the same check once a maintainer approves the run, and shows the problems and warnings on the diff.

##### Caution about adding new libraries
* We are conservative in adding new dependencies to the repository. Do your best to not add any new libraries on RTL. We believe this is the best strategy to keep the software safe from vulnerabilites.
* Confirm before starting by creating an issue about adding the library 
* The library should be popular, well maintained and pre-existing vulnerability free.

##### Handling Dependabot PRs (dependency updates)
Dependabot files its security PRs against `master`, but they are not merged individually: they conflict with each other on `package-lock.json`, and `master` only advances when a release is merged. Instead, all open Dependabot alerts are resolved together in a single dependency-update PR against the current release branch (see [#1633](https://github.com/Ride-The-Lightning/RTL/pull/1633) for an example). The process:

1. **Collect the targets.** Gather the fixed versions from every open Dependabot PR. Also review `npm audit` for findings *without* an open Dependabot PR — many are fixable in the same pass, and exact version pins in `package.json` can hide an available in-range fix for a direct dependency (check `fixAvailable` in `npm audit --json`).
2. **Apply the bumps.** Update the pins in `package.json` for direct dependencies (Dependabot's validated version for runtime deps; the latest patch of the same minor for build tooling). Keep all `@angular/*` framework packages on a single version, and the CLI line (`@angular/cli`, `@angular/build`, `@angular-devkit/build-angular`) on its own matching version — Angular is under devDependencies but is compiled into the shipped frontend bundle. Never run a blanket `npm audit fix`.
3. **Regenerate the lockfile from scratch.** Delete `package-lock.json` and `node_modules`, then run `npm install --legacy-peer-deps`. With `node_modules` left in place, npm can write entries without `resolved` and `integrity` ([npm/cli#4460](https://github.com/npm/cli/issues/4460)). This produces one clean, fully re-resolved tree instead of an incrementally patched lockfile, and typically picks up additional in-range fixes for deep transitive dependencies.
4. **Build both outputs.** Run `npm run buildbackend && npm run buildfrontend` to confirm they still build with the updated dependency tree. Nothing from it is committed: `backend/` and `frontend/` are not in the repository, and the next [release package](#release) is built with the updated dependencies.
5. **Verify before opening the PR.** `npm run lint`, `npm run test`, and a functional check against real nodes — the regtest fixture under `docker/` covers all three implementations (see `docker/README.md`).
6. **Open one PR** against the current release branch with a release-note entry summarizing the before/after `npm audit` counts. Once the release branch is merged to `master`, Dependabot closes its superseded PRs automatically.

Vulnerabilities in deprecated packages (e.g. an unmaintained dependency with no fixed release) cannot be resolved by version bumps — track those in a dedicated issue for a code-level replacement instead of leaving them in the batch PR.

##### <a name="release"></a>Release
`frontend/` and `backend/` are not in the repository. A release ships them in a package, `rtl-release-<tag>.tar.gz` and `rtl-release-<tag>.zip`: one top-level folder holding `rtl.js`, `package.json`, `package-lock.json`, `Sample-RTL-Config.json`, `LICENSE`, `frontend/` and `backend/`. The "Release package" workflow (`.github/workflows/ci.yml`) builds it from the tag, on Node 24 and from a clean install, and writes `SHA256SUMS`, the SHA-256 checksums of the two packages, of GitHub's two source archives and of `rtl-docker-image-<tag>.txt`, a one-line file that names the release's Docker image by its digest. Each maintainer who signs the release signs that one list, and all the signatures go into one file, `SHA256SUMS.asc`.

Before the release branch is merged into `master`, update the test coverage line under Code Health in its release notes. Copy the "Test coverage" line from the summary of the newest "Lint & Test" run on the release branch, or run `npm run coverage`, which prints the same line. Pull requests leave that line alone: it changes once per release, and a pull request that edits it conflicts with every other open one.

1. Once the release branch is merged into `master`, create and push the signed tag `vX.Y.Z`. It has to name the version in `package.json` (`vX.Y.Z` for `X.Y.Z-beta`), or the two workflows below stop. Check the commit before pushing: a ruleset keeps a `v*` tag from being moved or deleted afterwards. `docker-release.yml` builds the Docker images from the tag, also when it is started by hand, and prints the image's digest in its run summary. Wait for it to finish.
2. Create the GitHub release for the tag as a draft, then run the "Release package" workflow from the Actions tab with the tag as its version. It attaches the two packages, `rtl-docker-image-vX.Y.Z.txt` and the checksum list to the release, and stops if the image is not on Docker Hub yet. Publishing a release runs the workflow too, but then the release is public before its package and signatures are.
3. Each signer checks the list against a build and downloads of their own, then signs it. On Linux, with the tag checked out:
   ```
   bash .github/scripts/package-release.sh vX.Y.Z
   cd dist
   gh release download vX.Y.Z --pattern SHA256SUMS --pattern 'rtl-docker-image-*'
   curl -L -o RTL-X.Y.Z.tar.gz https://github.com/Ride-The-Lightning/RTL/archive/refs/tags/vX.Y.Z.tar.gz
   curl -L -o RTL-X.Y.Z.zip https://github.com/Ride-The-Lightning/RTL/archive/refs/tags/vX.Y.Z.zip
   sha256sum --check SHA256SUMS
   docker buildx imagetools inspect shahanafarooqui/rtl:vX.Y.Z
   ```
   All five lines must say `OK`: the two packages are the ones you just built, the two source archives are the ones you just downloaded, and the image file is the one on the release. The `Digest` the last command prints must be the one in `rtl-docker-image-vX.Y.Z.txt`. The image is not rebuilt: its base image and Alpine packages move, so it does not come out the same twice, and the signature records which image the tag pointed to. The script installs and builds a clean copy of the checked-out commit in `/tmp/rtl-release-build`, as the workflow does: the frontend's `runtime.*.js` comes out different in a different folder ([#1770](https://github.com/Ride-The-Lightning/RTL/issues/1770)), so a build made anywhere else does not match the list.

   On macOS or Windows, run `bash .github/scripts/package-release-in-docker.sh vX.Y.Z` in place of the first command. It runs the same script in a `node:24-bookworm` container, and needs Docker and a normal clone, not a git worktree. On macOS, check with `shasum -a 256 --check SHA256SUMS`. On x86-64 the container gives the same bytes as a build on Linux itself, with Node 22 as with Node 24. It has not been tried on Apple Silicon: if the checksums differ there, run it again with `DOCKER_DEFAULT_PLATFORM=linux/amd64` set.
4. Add your signature of the list to `SHA256SUMS.asc`, the one signature file of the release. If another maintainer has signed already, download their file first, so that yours is appended to it:
   ```
   gh release download vX.Y.Z --pattern SHA256SUMS.asc
   gpg --armor --detach-sign --output - SHA256SUMS >> SHA256SUMS.asc
   gpg --verify SHA256SUMS.asc SHA256SUMS
   gh release upload vX.Y.Z SHA256SUMS.asc --clobber
   ```
   The first command finds nothing when you are the first to sign; go on. `gpg --verify` must report a good signature for every signer so far. The file replaces the `.asc` per archive that releases up to 0.15.18 had.
5. Give the release page the install steps from the [README](.github/README.md#install) with the version filled in, then publish it. The signing keys are listed in [SECURITY.md](SECURITY.md#release-signing-keys); a new signer adds theirs there first. The workflow leaves a file that is already attached as it is, so a later run does not replace a package or a list that is signed.

Two repository rulesets (Settings, Rules, Rulesets) protect what a release is made from: a `v*` tag cannot be moved or deleted, and `master` and the `Release-*` branches cannot be force-pushed or deleted. To delete an old release branch, an admin switches the branch ruleset off for that moment.

GitHub's immutable releases setting (Settings, General, Releases) is off. Turn it on once 0.16.0 has gone through the steps above: from then on the files and the tag of a published release cannot change, so every signer has to sign while the release is still a draft.

#### <a name="codereview"></a>Code Review
Review the whole diff, not only `src/` and `server/`. Some files in a PR can't be judged by reading them, or change more than the fix needs:

* **Build output (`frontend/`, `backend/`).** Neither folder is in the repository, and `.gitignore` keeps a local build out of a commit. Don't merge a pull request that adds either: `main.*.js` is about 3 MB of minified code that GitHub collapses, so it could carry anything. Ask for them to be taken out (`git rm -r --cached frontend backend`). `npm run check` and CI fail such a pull request, but CI only runs after a maintainer approves it.
* **CI configuration (`.github/workflows/`).** A bug fix or feature has no reason to add or edit a workflow. Ask for unrelated workflow changes to be removed, even harmless-looking ones such as a helper for running checks on the contributor's fork, which would otherwise land in the repository as dead configuration. Don't approve a PR's workflow runs while it changes a workflow without a reason. The repository requires a maintainer to approve every workflow run on a PR from an outside contributor, and that approval covers every workflow the PR triggers, including one the PR adds itself. So check `.github/workflows/` in the diff before approving. Changes to CI belong in their own PR, agreed in an issue first. A workflow names an action by its commit, with the version in a comment (`uses: actions/checkout@<commit> # v4.4.0`), so that a moved tag cannot change what runs; to update one, change the commit and the comment together.
* **Dependencies.** New libraries need an issue first (see [Caution about adding new libraries](#code)), and `package-lock.json` should change only as much as the PR needs.
