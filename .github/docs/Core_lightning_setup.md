![](../screenshots/RTL-CLN-Arch-3.png)

## RTL Core lightning setup

* [Introduction](#intro)
* [Pre-requisite](#prereq)
* [Architecture](#arch)
* [Installation](#install)
* [Prep for execution](#prep)
* [Start the server and access the app](#start)

### <a name="intro"></a>Introduction
RTL is now enabled to manage lightning nodes running Core Lightning

Follow the below steps to install and setup RTL to run on Core Lightning

### <a name="prereq"></a>Pre-requisites:
1. Functioning Core Lightning node. Follow install instructions on their [github](https://github.com/ElementsProject/lightning)
2. NodeJS - Can be downloaded [here](https://nodejs.org/en/download)
3. CLNRest - Ensure that core lightning's `CLNRest` API server is configured. Configuration instructions [here](https://docs.corelightning.org/docs/rest#configuration)
4. Create/reuse core-lightning's rune. Check [`createrune`](https://docs.corelightning.org/reference/lightning-createrune) and [`showrunes`](https://docs.corelightning.org/reference/lightning-showrunes) documentation for more details on how to create runes
4. Copy the `rune` and save it in a file which must be accessible to RTL. The content of the file must be `LIGHTNING_RUNE="<your-rune>"`

### <a name="arch"></a>Architecture
![](../screenshots/RTL-CLN-Arch-2.png)

### <a name="install"></a>Installation:
Every [release](https://github.com/Ride-The-Lightning/RTL/releases) has a ready-to-run package attached, `rtl-release-<version>.tar.gz` (also as `.zip`), and a list of checksums, `SHA256SUMS`, which covers the packages, the source archives and the Docker image. `SHA256SUMS.asc` holds a signature of that list from each maintainer who signed the release. From v0.16.0 the built `frontend` and `backend` folders come in that package and are no longer in the git repository, so a git checkout has to be built before it runs.

#### First time setup
Download the package, `SHA256SUMS` and `SHA256SUMS.asc` from the release page, import the signing keys listed in [SECURITY.md](../../SECURITY.md#release-signing-keys), then run the commands below with your version in place of `v0.16.0`. Go on only if the first command reports a `Good signature` from a key you trust and the second prints `OK` for the package. For a signer whose key you have not imported, `gpg` says `No public key`:
```
$ gpg --verify SHA256SUMS.asc SHA256SUMS
$ sha256sum --check --ignore-missing SHA256SUMS
$ mkdir RTL
$ tar -xzf rtl-release-v0.16.0.tar.gz -C RTL --strip-components=1
$ cd RTL
$ npm ci --omit=dev --legacy-peer-deps
```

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
RTL requires its own config file `RTL-Config.json`, to start the server and provide user authentication on the app
* Rename the file `Sample-RTL-Config.json` to `RTL-Config.json` located at`./RTL`
* Locate the complete path of the readable `.commando` file on your node
* Modify the RTL conf file per the example file below

Ensure that the follow values are correct per your config:
* `lnImplementation` - This should be `CLN`, indicating that RTL is connecting to a core lightning node
* `runePath` - Path of the folder including **filename** which contains the `rune` for the node. The content of the file must be `LIGHTNING_RUNE="<your-rune>"`
* `lnServerUrl` - complete url with ip address and port of the CLNRest server
* `multiPass` - Specify the password (in plain text) to access RTL. This password will be hashed and not stored as plain text
* `configPath` (optional) - File path of the core lightning config file, if RTL server is local to the core lightning server

```
{
  "multiPass": <password required for accessing RTL>,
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
      "lnNode": "Core Lightning Testnet # 1",
      "lnImplementation": "CLN",
      "authentication": {
        "runePath": "<Modify to include the path of the folder including filename which contains `rune`>",
        "configPath": "<Optional - Config file path for core lightning>"
      },
      "settings": {
        "userPersona": "OPERATOR",
        "themeMode": "DAY",
        "themeColor": "PURPLE",
        "bitcoindConfigPath": "",
        "logLevel": "INFO",
        "fiatConversion": false,
        "unannouncedChannels": false,
        "lnServerUrl": "https://<CLNRest api server ip address>:3001",
        "blockExplorerUrl": "<Default: https://mempool.space>"
      }
    }
  ]
}
```
### <a name="start"></a>Start the server and access the app
Run the following command:

`$ node rtl`

If the server started successfully, you should get the below output on the console:

`$ Server is up and running on 127.0.0.1:3000, please open the UI at http://127.0.0.1:3000 or your proxy configured url.`

That is the output with `"host": "127.0.0.1"` in `RTL-Config.json`. Without a `host` it reads `running on all network interfaces`, which means other machines can connect; see [which network interfaces RTL listens on](./Application_configurations.md#which-network-interfaces-rtl-listens-on).

Open your browser at the following address: http://localhost:3000 to access the RTL app

### Detailed config and instructions
For detailed config and access options and other information, view the main readme page
