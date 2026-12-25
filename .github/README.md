## Ride The Lightning (RTL)
![](./screenshots/RTL-LND-Dashboard.png)

<a href="https://snyk.io/test/github/Ride-The-Lightning/RTL"><img src="https://snyk.io/test/github/Ride-The-Lightning/RTL/badge.svg" alt="Known Vulnerabilities" data-canonical-src="https://snyk.io/test/github/Ride-The-Lightning/RTL" style="max-width:100%;"></a>
[![license](https://img.shields.io/github/license/DAVFoundation/captain-n3m0.svg?style=flat-square)](https://github.com/DAVFoundation/captain-n3m0/blob/master/LICENSE)

**Intro** -- [Application Features](./docs/Application_features.md) -- [Road Map](./docs/Roadmap.md) -- [Application Configurations](./docs/Application_configurations.md) -- [Core Lightning](./docs/Core_lightning_setup.md) -- [Eclair](./docs/Eclair_setup.md) -- [Contribution](./docs/Contributing.md) -- [Release Notes](../release-notes)

* [Introduction](#intro)
* [Architecture](#arch)
* [Prerequisites](#prereq)
* [Installation](#install)
* [Prep For Execution](#prep)
* [Start The Server](#start)
* [Access The Application](#access)
* [Security](#security)
* [Troubleshooting](#trouble)

### <a name="intro"></a>Introduction
RTL is a full function, device agnostic, web user interface to help manage lightning node operations.
RTL is available on [LND](https://github.com/lightningnetwork/lnd), [CoreLightning](https://github.com/ElementsProject/lightning) and [Eclair](https://github.com/ACINQ/eclair) implementations.

* Core Lightning users, refer to [this](./docs/Core_lightning_setup.md) page for install instructions.
* Eclair users, refer to [this](./docs/Eclair_setup.md) page for install instructions.
* LND users, follow the instructions below

Pre-requisite for running RTL is a functioning and synced LND node. If you are a Raspberry Pi or a Linux user, you can follow the famous Stadicus's [guide](https://stadicus.github.io/RaspiBolt/) to setup a Bitcoin + Lighting node.

RTL is available on the below platforms/services:
* [RaspiBlitz](https://github.com/rootzoll/raspiblitz)
* [Nodl](https://www.nodl.it/)
* [BTCPayserver](https://github.com/btcpayserver/btcpayserver-docker)
* [Blockdaemon](https://blockdaemon.com/bitcoin-lightning-protocol-details)
* [myNode](http://mynodebtc.com)
* [Lux Node](https://luxnode.io/product/lux-node/)
* [BCubium](https://bgeometrics.com)
* [Start9Labs](https://start9labs.com)
* [Umbrel](https://github.com/getumbrel/umbrel)
* [Sovran Systems](https://sovransystems.com)

Docker Image: https://hub.docker.com/r/shahanafarooqui/rtl

From v0.16.0 a release names its image by digest in `rtl-docker-image-<version>.txt`, which the signed `SHA256SUMS` covers. After verifying that file as in [Installation](#install), pull exactly that image with `docker pull "$(cat rtl-docker-image-v0.16.0.txt)"`.

### <a name="arch"></a>Architecture
![](./screenshots/RTL-LND-Arch-2.png)

### <a name="prereq"></a>Prerequisites
* Functioning and synced LND lightning node.
* Node.js v22.23.5 or above on the 22 line, v24.22.3 or above on the 24 line, or v26.15.1 or above, which can be downloaded [here](https://nodejs.org/en/download/)
* Recommended Browsers: Chrome, Firefox, MS Edge

### <a name="install"></a>Installation
Every [release](https://github.com/Ride-The-Lightning/RTL/releases) has a ready-to-run package attached, `rtl-release-<version>.tar.gz` (also as `.zip`), and a list of checksums, `SHA256SUMS`, which covers the packages, the source archives and the Docker image. `SHA256SUMS.asc` holds a signature of that list from each maintainer who signed the release. From v0.16.0 the built `frontend` and `backend` folders come in that package and are no longer in the git repository, so a git checkout has to be built before it runs.

#### First time setup
Download the package, `SHA256SUMS` and `SHA256SUMS.asc` from the release page, import the signing keys listed in [SECURITY.md](../SECURITY.md#release-signing-keys), then run the commands below with your version in place of `v0.16.0`. Go on only if the first command reports a `Good signature` from a key you trust and the second prints `OK` for the package. For a signer whose key you have not imported, `gpg` says `No public key`:
```
$ gpg --verify SHA256SUMS.asc SHA256SUMS
$ sha256sum --check --ignore-missing SHA256SUMS
$ mkdir RTL
$ tar -xzf rtl-release-v0.16.0.tar.gz -C RTL --strip-components=1
$ cd RTL
$ npm ci --omit=dev --legacy-peer-deps
```

On macOS the same package and commands work, with these differences:
* `gpg` is not part of macOS. Install it first, for example with `brew install gnupg`.
* Check the package with `shasum -a 256 --check --ignore-missing SHA256SUMS` in place of the `sha256sum` command.
* If the macOS firewall is on, it may ask whether `node` can accept incoming connections when RTL starts. Only other machines need that; to keep RTL on this machine, set `"host": "127.0.0.1"` as described in [Prep for Execution](#prep).
* The [service setup](#optional-running-rtl-as-a-service-rpi-or-linux-platform-users) below uses systemd, which macOS does not have. Start RTL with `node rtl`.

#### Or: Update an existing install
`RTL-Config.json` and the database stay as they are. This also works in a folder that was installed with `git clone`.
```
$ cd RTL
$ rm -rf frontend backend
$ tar -xzf ../rtl-release-v0.16.0.tar.gz --strip-components=1
$ npm ci --omit=dev --legacy-peer-deps
```

#### Or: Build from source
```
$ git clone https://github.com/Ride-The-Lightning/RTL.git
$ cd RTL
$ git checkout v0.16.0
$ npm ci --legacy-peer-deps
$ npm run buildbackend
$ npm run buildfrontend
```
The frontend build can take several minutes and close to 5 GB of memory, so on a small machine such as a Raspberry Pi use the package. To update a source install, `git pull` or check out the new tag, then run the last three commands again.

### <a name="prep"></a>Prep for Execution
RTL requires its own config file `RTL-Config.json`, to start the server and provide user authentication on the app.

*Advanced users can refer to [this page](./docs/Multi_node_setup.md), for config settings required to manage multiple nodes*

* Rename the file `Sample-RTL-Config.json` to `RTL-Config.json` located at`./RTL`.
* Locate the complete path of the readable macroon file (admin.macroon) on your node and the lnd.conf file.
* Modify the `RTL-Config.json` file per the example file below
* If RTL should only be reachable from the machine it runs on, add `"host": "127.0.0.1"`. Without a `host`, RTL listens on all network interfaces; see [which network interfaces RTL listens on](./docs/Application_configurations.md#which-network-interfaces-rtl-listens-on).

Example RTL-Config.json:
```
{
  "multiPass": "password",
  "port": "3000",
  "defaultNodeIndex": 1,
  "dbDirectoryPath": "<Complete path of the folder where rtl's database file should be saved>",
  "SSO": {
    "rtlSSO": 0,
    "rtlCookiePath": "",
    "logoutRedirectLink": ""
  },
  "nodes": [
    {
      "index": 1,
      "lnNode": "LND Testnet",
      "lnImplementation": "LND",
      "authentication": {
        "macaroonPath": "<Complete path of the folder containing LND admin.macaroon for the node>",
        "runePath": "<Complete path including filename for CLN rune for the node, rune format 'LIGHTNING_RUNE="your-rune"'>",
        "lnApiPassword": "<Can be used to provide password in ECL implementation>",
        "swapMacaroonPath": "<Complete path of the folder containing Loop's loop.macaroon for the node>",
        "configPath": "<Optional:Path of the .conf if present locally or empty>",
      },
      "settings": {
        "userPersona": "OPERATOR",
        "themeMode": "DAY",
        "themeColor": "PURPLE",
        "channelBackupPath": "C:\\RTL\\backup\\node-1",
        "bitcoindConfigPath": "<Optional: path of bitcoind.conf path if available locally>",
        "logLevel": "INFO",
        "fiatConversion": false,
        "unannouncedChannels": false,
        "lnServerUrl": "<url for LND REST APIs for node #1 e.g. https://192.168.0.1:8080>",
        "swapServerUrl": "<url for swap server REST APIs for the node. e.g. https://127.0.0.1:8081>",
        "blockExplorerUrl": "<url for local or centralized block explorer. e.g. https://mempool.space>"
      }
    }
  ]
}
```
For details on all the configuration options refer to [this page](./docs/Application_configurations.md).

#### User Authentication on RTL
RTL requires the user to be authenticated by the application first, before allowing access to LND functions.
Specific password must be provided in RTL-Config.json (in plain text) for authentication. Password should be set with `multiPass:<user defined>` in the `Authentication` section of RTL-Config.json. Default initial password is `password`; RTL asks for it to be changed at the first login, and nothing else works until it is.

For hosted solutions such as BTCPayServer, we implemented an "SSO" setup using a one-time-use cookie. For other vendors which have their own authentication service, we introduced a "disableAuth" option, which disables authentication at the RTL level. When using this option, the authentication security is the responsibility of the Vendor. This option is NOT recommended for standalone users of RTL.

### <a name="start"></a>Start the Server
Run the following command:

`$ node rtl` 

If the server started successfully, you should get the below output on the console:

`$ Server is up and running on 127.0.0.1:3000, please open the UI at http://127.0.0.1:3000 or your proxy configured url.`

That is the output with `"host": "127.0.0.1"` in `RTL-Config.json`. Without a `host` it reads `running on all network interfaces`, which means other machines can connect; see [which network interfaces RTL listens on](./docs/Application_configurations.md#which-network-interfaces-rtl-listens-on).

#### Optional: Running RTL as a service (Rpi or Linux platform users)
In case you are running a headless Rpi or a Linux node, you can configure RTL as a service.

* Create RTL systemd unit and with the following content. Save and exit.
```bash
# Raspibolt RTL: systemd unit for RTL
# /etc/systemd/system/RTL.service

[Unit]
Description=RTL daemon
Wants=lnd.service
After=lnd.service

[Service]
ExecStart=/usr/bin/node <Full path of the RTL folder>/rtl
User=<user>
Restart=always
TimeoutSec=120
RestartSec=30

[Install]
WantedBy=multi-user.target
```

* enable and start RTL
```
$ sudo systemctl enable RTL
$ sudo systemctl start RTL
```
* montior the RTL log file in realtime(exit with Ctrl-C)

`$ sudo journalctl -f -u RTL`

### <a name="access"></a>Accessing the Application
You can access the application in multiple setups (Please make note of the 4th exception):
1. Same device as the server:
Open your browser at the following address: http://localhost:3000 to access the RTL application.

2. Remotely from another device on the same local network (home network) as the node(RTL server+LND running on the same device):
* Ensure that the if a firewall running on your node, it allows access on port 3000 (or the custom port configured for RTL).
* Determine the IP address of your node to access the application.
E.g. if the IP address of your node is 192.168.0.15 then open your browser at the following address: http://192.168.0.15:3000 to access RTL.

3. Config tweaks for running RTL server and LND on separate devices on the same network can be found [here](./docs/RTL_setups.md).

4. Any Other setup: **Please be advised, if you are accessing your node remotely via RTL, its critical to encrypt the communication via use of https. You can use solutions like nginx and letsencrypt or TOR to setup secure access for RTL.** 
- Sample SSL setup guide can be found [here](./docs/RTL_SSL_setup.md)
- (For advanced users) A sample SSL guide to serve remote access over an encrypted Tor connection can be found [here](./docs/RTL_TOR_setup.md)

### <a name="security"></a>Security
RTL holds your node's credentials, so a security flaw in RTL could let an attacker act on your node — including moving funds. Please **report security vulnerabilities privately** — not in a public issue. See [SECURITY.md](../SECURITY.md) for the reporting channels (GitHub private vulnerability reporting or email), the PGP key, what is in and out of scope, and what to expect after you report.

### <a name="trouble"></a>Troubleshooting
In case you are running into issues with the application or if you have feedback, feel free to open issues on our github repo.
You can also reach out to us via twitter DM on [@Suheb__](https://twitter.com/Suheb__) or [@RTL_App](https://twitter.com/RTL_App). Thanks for your interest. (For security vulnerabilities, please use the channels in [SECURITY.md](../SECURITY.md) rather than a DM or a public issue.)
