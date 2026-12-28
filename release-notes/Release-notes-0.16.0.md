# Release Notes — 0.16.0

This document collects the changes that go into the 0.16.0 release. Each PR merged for
this release should add its entry under the appropriate section below.

## Installation and Upgrade

- **RTL is installed from a release package: the built `frontend/` and `backend/` folders are
  no longer in the git repository** ([#1870](https://github.com/Ride-The-Lightning/RTL/pull/1870),
  fixes [#872](https://github.com/Ride-The-Lightning/RTL/issues/872)).
  Up to 0.15.18 both folders were committed, so `git clone` or `git pull` followed by
  `npm ci --omit=dev` gave an RTL that runs. The price was that every pull request rebuilt and
  committed a 3 MB minified bundle that nobody can review by reading it, and old bundles had
  grown to about 40% of the repository. From 0.16.0 the folders are built for each release and
  shipped with it.
  - **The package.** Each release has `rtl-release-v<version>.tar.gz` and
    `rtl-release-v<version>.zip` attached. Under one top-level folder,
    `rtl-release-v<version>/`, they hold `rtl.js`, `package.json`, `package-lock.json`,
    `Sample-RTL-Config.json`, `LICENSE`, `frontend/` and `backend/`, which is what a git
    checkout of 0.15.18 needed to run. Extract it and run
    `npm ci --omit=dev --legacy-peer-deps` as before. To update an existing folder, including
    one made with `git clone`, delete its `frontend` and `backend` and extract the package over
    it with `--strip-components=1`; `RTL-Config.json` and the database are not touched. The
    [README](../.github/README.md#install) has the commands.
  - **One checksum list and one signature file.** `SHA256SUMS` lists the SHA-256 checksums of
    both packages and of the two source archives (as `RTL-<version>.tar.gz` and
    `RTL-<version>.zip`, the names the release page gives them). `SHA256SUMS.asc` holds a
    signature of that list from each maintainer who signed the release. Together they replace
    the `.asc` file per archive that releases up to 0.15.18 had. Verify with
    `gpg --verify SHA256SUMS.asc SHA256SUMS`, then check the download against the list with
    `sha256sum --check --ignore-missing SHA256SUMS`.
  - **A git checkout no longer runs as it is.** After a `git pull` to 0.16.0 the two folders
    are gone, and `node rtl` stops with a message saying so. Either switch to the package, or
    build the checkout: `npm ci --legacy-peer-deps` (without `--omit=dev`), then
    `npm run buildbackend` and `npm run buildfrontend`. The frontend build needs close to 5 GB
    of memory, so the package is the better choice on a Raspberry Pi.
  - **The Docker image is unaffected.** It was already built from source.
  - **For distributions that package RTL.** One that takes the tag's source archive
    (`archive/refs/tags/v<version>.tar.gz`) and runs the `frontend` and `backend` inside it, as
    nix-bitcoin, Sovran Systems and myNode do, can fetch
    `releases/download/v<version>/rtl-release-v<version>.tar.gz` instead: the same files in the
    same layout, `package-lock.json` included. One that clones the repository and runs
    `npm install --omit=dev`, as RaspiBlitz does, can download and extract the package in
    place of the clone, or keep the clone and build it with the three commands above. One that
    checked the download with `git verify-tag` or with `v<version>.tar.gz.asc` now verifies
    `SHA256SUMS` with `SHA256SUMS.asc` and checks the download against it. The tag stays
    signed, for a build from source.
- The [README](../.github/README.md#install) says what differs when installing the package on
  macOS: getting `gpg`, checking the checksum with `shasum`, the firewall prompt and running
  without systemd ([#1886](https://github.com/Ride-The-Lightning/RTL/pull/1886)).
- **A release names its Docker image by digest, and the signing keys are listed in the
  repository** ([#1887](https://github.com/Ride-The-Lightning/RTL/pull/1887)).
  `rtl-docker-image-v<version>.txt` on the release holds the image as
  `shahanafarooqui/rtl:v<version>@sha256:...`, and `SHA256SUMS` covers that file, so the
  maintainers' signatures also say which image belongs to the release. After verifying,
  `docker pull "$(cat rtl-docker-image-v<version>.txt)"` pulls exactly that image. The
  fingerprints of the signing keys are in
  [SECURITY.md](../SECURITY.md#release-signing-keys), no longer only on the release page.
- The release signing keys in [SECURITY.md](../SECURITY.md#release-signing-keys) now include
  Shahana Farooqui's key, which signs releases from 0.16.0 on. Import it as well, or
  `gpg --verify` reports `No public key` for that signature
  ([#1894](https://github.com/Ride-The-Lightning/RTL/pull/1894)).

## Bug Fixes

- Core Lightning: the Open Channel dialog no longer fails with "'feerate' should be an integer
  with optional perkw/perkb, not ''" when no fee rate is chosen under Advanced Options. The
  dialog sent an empty fee rate, which the node rejects (seen on v26.06.8); it is now left out,
  so the node uses its default
  ([#1877](https://github.com/Ride-The-Lightning/RTL/pull/1877)).
- Eclair: Routing (Forwarding History, Routing Peers) and Reports (Routing, Transactions) no
  longer stay empty until Lightning > Transactions has been opened, and empty again after each
  page reload. Since 0.15.1 the payments these screens read were fetched only by the payments
  table; they are now fetched when the node loads, as on LND and Core Lightning
  ([#1880](https://github.com/Ride-The-Lightning/RTL/pull/1880)).
- Core Lightning: the on-chain balances are right while a transaction is unconfirmed. Total left
  out unconfirmed funds and Confirmed was reduced by them; Total is now Confirmed plus
  Unconfirmed, as on LND and Eclair. Coins the node has reserved, usually because a pending
  transaction is spending them, are in none of the three, as on LND: counting them would count
  the change of that transaction twice. The dialogs that open a channel now take the confirmed
  balance as the maximum amount, and Coin Selection there and in Send Funds no longer offers
  reserved coins, which the node refuses
  ([#1888](https://github.com/Ride-The-Lightning/RTL/pull/1888)).
- LND: a channel backup that fails no longer destroys the one already saved. RTL emptied a
  channel's backup file before it asked LND for the new backup, so an error from the node left
  it at 0 bytes, and a write that failed part way could cut short the file of one channel or
  of all channels. The new backup is now fetched and written in full before it replaces the old
  one, and an empty reply is refused
  ([#1889](https://github.com/Ride-The-Lightning/RTL/pull/1889)).
- A payment whose outcome is not known is no longer reported as failed, or as sent. After a
  timeout or a lost connection the node may still complete it, so RTL now says that and asks to
  check Payments before trying again
  ([#1893](https://github.com/Ride-The-Lightning/RTL/pull/1893)).
  - LND: RTL replied only when the last update was a success or a failure, so a stream that ended
    in flight or empty left the spinner up. A timeout after the first update read "Payment Sent
    Successfully", and a success sent as a single update was answered as an error. The channel
    rebalance dialog no longer offers Start Again when the outcome is unknown.
  - Core Lightning: a payment the node reports as pending read "Payment Sent Successfully".
  - Eclair: an internal error, which Eclair also answers to its own timeouts, read "Send Payment
    Failed".

## Enhancements

- The screens and dialogs were checked against each other for spacing, corners, type and
  colours, and now follow one standard. Buttons, dialogs, form fields, menus and snackbars
  have the 2px corners of cards and tables (they had 4px); alerts are readable in night mode,
  where they kept their day colours; Settings, Node Config, Help and Loop have the page margin
  of the node pages; and the content under a tab starts at the same inset on LND, Core
  Lightning and Eclair, where it ranged from 17px to 80px. The theme's corner and several
  other rules named Material classes that no longer exist since the move to MDC, and padding
  had been added component by component. The values now come from design tokens
  (`shared/theme/styles/tokens.scss`), dialogs share one header component, and 770 lines of
  style rules that matched nothing are gone. On phones and tablets, where padding shrank to
  2px, the content of a dialog, a box or a table now keeps its margin, buttons side by side
  are a step apart, a dialog uses 95% of a phone's width (Material capped it at 80%), the
  login card and the report scroller fit a phone, and a table wider than the screen scrolls
  from its first column (14 tables were cut off on the left). The login logo is whole at
  every width (it was cut in a window 506 to 600px or 901 to 959px wide, and beyond 3380px).
  Dashboard card titles in day mode and red text in night mode now have readable contrast
  ([#1882](https://github.com/Ride-The-Lightning/RTL/pull/1882)).
- The screens were compared with RTL's design mock-ups and brought back to them where RTL had
  drifted. Text follows one scale (12, 14, 16 and 20px, and 24px for the login and the
  explained pages), and corners are 4px everywhere, the design's value, in place of the 2px of
  the entry above. In day mode, titles are blue-grey on a cool grey page, and alerts and the
  backdrop of a dialog are lighter. The active tab's label takes the skin colour, a tab's count
  sits on the label's line, and a card's tab bar runs from edge to edge. A secondary button and
  the row action of a table have a neutral outline, and a filled button has a shadow. The menu
  highlights the current page, opens the group of the page shown and lines up with the toolbar,
  whose title is centred in the window. On the dashboard, the titles, labels and rows of
  neighbouring cards line up, values are 16px in regular weight, and the Receive and Pay card
  fills its width. The Send Payment and Create Invoice dialogs and the pages that explain Loop
  and Circular Rebalance are narrower, the Payment Request field starts at one line and grows
  with the text, and a field that opens a list of peers or channels shows a caret. A finished
  step keeps its summary, the 2FA and Loop dialogs tick every step once the flow is done, and
  the channel step of Add Peer keeps its fee fields under Advanced Options. The Loop dialog
  says "Loop Out" and "Loop In" as the page does, and its bottom button reads "Cancel" until
  the result. Node Settings arrives with its first panel open, the Password and Two Factor
  Authentication sections are framed, the Verify page always shows its result section, and an
  LND invoice shows its payment hash under Show Advanced, as on Core Lightning and Eclair. Two
  faults found on the way are fixed: LND's channel tables showed no "no channels", loading or
  error message, because they waited for an action name that no longer exists, and the dialog
  that turns 2FA off carried the title of the one that turns it on
  ([#1883](https://github.com/Ride-The-Lightning/RTL/pull/1883)).
- LND and Core Lightning: On-chain > Receive preselects Bech32 (P2WKH) as the address type
  again, as it did up to 0.14.0. Since 0.14.1 it preselected Taproot (P2TR). Taproot and P2SH
  remain in the list. On LND below 0.15.0, which has no Taproot addresses, the field started
  empty and Generate Address still asked the node for one
  ([#1885](https://github.com/Ride-The-Lightning/RTL/pull/1885)).

## Code Health

- Test coverage at this release: backend 85.0% of lines and 85.0% of branches, frontend 68.3% of
  lines and 40.1% of branches.
- Added backend unit tests covering the previously untested CLN controllers (on-chain, channels,
  invoices, offers, peers, network, getInfo, utility), Eclair on-chain, LND on-chain/fees/switch/message,
  page settings, database service, and configuration loader
  ([#1872](https://github.com/Ride-The-Lightning/RTL/pull/1872)).
- Added frontend unit tests covering the Root, LND, CLN, and Eclair NgRx reducers and selectors,
  route auth guards, login/2FA flow, currency/on-chain send conversion, and critical node
  initialization, WebSocket, channel balance, and 401 session-expiry effects
  ([#1874](https://github.com/Ride-The-Lightning/RTL/pull/1874)).
- Added frontend unit tests for the everyday node actions on LND, Core Lightning and Eclair: creating
  an invoice, connecting a peer, opening and closing a channel, disconnecting a peer, generating an
  on-chain address and sending a payment on Eclair, from the form to the request sent to the node
  and what is shown when it succeeds or fails
  ([#1875](https://github.com/Ride-The-Lightning/RTL/pull/1875)).
- Removed what was left of PeerSwap and Boltz in the UI, as both services are deprecated
  ([#1884](https://github.com/Ride-The-Lightning/RTL/pull/1884)). The Boltz screens went in 0.15.13
  and PeerSwap's screens never shipped, but the `enablePeerswap` node setting and its
  `ENABLE_PEERSWAP` environment variable stayed, read by menu and page layout code with nothing
  left to show. The setting, that code and the unused PeerSwap constants are gone, and the Help
  page no longer describes the Services tab that Node Config lost in 0.15.12. A configuration
  that still sets `enablePeerswap` or `ENABLE_PEERSWAP` keeps working: RTL ignores both, and they
  can be deleted.
- The backend tests of the LND channel backup wait for each backup to report its result instead of
  a fixed time, which was too short on a busy machine and failed distribution builds
  ([#1892](https://github.com/Ride-The-Lightning/RTL/pull/1892)).

## Dependencies

- The two `http-proxy-middleware` overrides are keyed by major version instead of by parent package,
  so npm 11 and later no longer ask the registry about 12 locked packages during `npm ci`, which
  broke offline builds of 0.15.19. No version changes ([#1891](https://github.com/Ride-The-Lightning/RTL/pull/1891)).
- Added `@playwright/test` 1.66.1 as a development dependency, for the end-to-end suite. It brings
  three packages (`@playwright/test`, `playwright` and `playwright-core`, all Apache-2.0), runs
  nothing at install and downloads no browser: the suite drives the Chrome that is already
  installed. `npm ci --omit=dev` does not install it, and it is in neither the release package nor
  the Docker image ([#1878](https://github.com/Ride-The-Lightning/RTL/pull/1878)).

- `package-lock.json` has the download URL and integrity hash of every package again. Since 0.15.13
  they were missing for most packages, so `npm ci` checked those only against the hash the registry
  sent, not against the lockfile. No version changes. `npm run check` now fails a lockfile with
  such entries ([#1890](https://github.com/Ride-The-Lightning/RTL/pull/1890)).

## Developer Tooling

- Pull requests no longer carry `frontend/` and `backend/`; `npm run check` and CI fail one
  that adds them, and a release workflow builds and attaches the package
  ([#1870](https://github.com/Ride-The-Lightning/RTL/pull/1870),
  fixes [#1770](https://github.com/Ride-The-Lightning/RTL/issues/1770)).
- `npm run coverage` reports the test coverage of the backend and the frontend, and a Coverage job
  in CI shows it in the summary of each "Lint & Test" run
  ([#1876](https://github.com/Ride-The-Lightning/RTL/pull/1876)).
- The "Lint & Test" workflow's `actions/checkout`, `actions/setup-node` and `actions/cache` move to
  versions that run on Node 24 (v7, v7 and v6), which ends the Node 20 deprecation warning on
  every job ([#1876](https://github.com/Ride-The-Lightning/RTL/pull/1876)).
- `npm run e2e` tests RTL in a browser against real nodes on the regtest fixture, through RTL's
  own screens: a channel and a payment between two nodes of each implementation and between LND,
  Core Lightning and Eclair in both directions, channel management (a chosen fee rate, the fee
  policy, a backup, a forced close), a payment routed through a middle node, on-chain sends,
  offers, and RTL itself (login, node change, settings, page layout, password change, two-factor
  login, default node, session end, lockout). `npm run coverage` shows which step passed for
  which implementations; a failure between different implementations is reported as a warning
  and does not fail the run. In CI it has a workflow of its own, which runs when a pull request
  is merged into `master` or when started by hand
  ([#1878](https://github.com/Ride-The-Lightning/RTL/pull/1878)).
- The end-to-end suite also runs once a night on the newest `Release-x.y.z` branch, when
  something was pushed to it since the previous night's run. The scheduled run takes its steps
  from `master`'s `e2e.yml` and the suite from the release branch, and a failed one notifies
  only the person who last edited the workflow's cron line
  ([#1879](https://github.com/Ride-The-Lightning/RTL/pull/1879)).
- The regtest fixture and the end-to-end suite move to LND v0.21.8 and v0.22.0, Core Lightning
  v26.12.1, Eclair 0.14.10 and Bitcoin Core 32.1
  ([#1881](https://github.com/Ride-The-Lightning/RTL/pull/1881)).
- The `rtl-docker-fixture` agent skill is shorter and keeps command output out of the agent's context
  ([#1886](https://github.com/Ride-The-Lightning/RTL/pull/1886)).
- Release process: the Docker image is always built from its tag, a tag has to match the
  version in `package.json`, workflow actions are pinned to commits, a signer on macOS can
  rebuild the package in a container, and `npm run check` warns about a bug fix without a
  regression test ([#1887](https://github.com/Ride-The-Lightning/RTL/pull/1887)).
