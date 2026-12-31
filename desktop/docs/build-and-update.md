# Build and update Library Code

The export contains the Library client and changes to Code-OSS. It does not contain the shared Library server, credentials, conversations or a prebuilt application. Connect to your existing Library service with the application-level `library.endpoint` setting; the default is `http://127.0.0.1:8744`.

## Reconstruct the source

Start the Library backend using the repository quick start. From `desktop/` in the GitHub checkout, or the root of an extracted desktop source archive, run these commands once:

```sh
git init vscode
git -C vscode remote add origin https://github.com/microsoft/vscode.git
upstream_commit=$(python3 -c 'import json; print(json.load(open("docs/upstream.json"))["commit"])')
git -C vscode fetch --depth=1 origin "$upstream_commit"
git -C vscode checkout --detach FETCH_HEAD
git -C vscode apply ../upstream.patch
cp -R native-additions/. vscode/
```

Install Xcode Command Line Tools (`xcode-select --install`), the Node version in `vscode/.nvmrc`, and the `pnpm` version in `vscode/package.json`. Keep `node`, `npm`, and `pnpm` on PATH.

1. In `vscode/`, run `pnpm install --frozen-lockfile`.
2. In `integration/ui/`, run `npm ci`.
3. At the export root, run `python3 integration/build.py`.
4. In `vscode/`, run `pnpm run gulp vscode-darwin-arm64`.

The default macOS Apple Silicon candidate is `VSCode-darwin-arm64/Library Code.app`. Development runs use `integration/launch.sh` with a separate profile. The bundled map assets have a hash manifest; the portable build verifies them without requiring another source repository.

## Verify and install

Verify the candidate's behavior in an isolated profile against synthetic data before replacing your daily client. Sign the complete candidate after packaging:

```sh
codesign --force --deep --sign - "VSCode-darwin-arm64/Library Code.app"
codesign --verify --deep --strict "VSCode-darwin-arm64/Library Code.app"
python3 integration/install.py --candidate-hash
```

Record the printed whole-bundle hash and the `sourceHash` from the candidate's `Contents/Resources/app/extensions/library-code/build-info.json`. Then install that exact candidate:

```sh
python3 integration/install.py --install \
  --expected-sha256 REVIEWED_BUNDLE_SHA256 \
  --expected-extension-hash REVIEWED_EXTENSION_SOURCE_HASH
```

For a running daily app, add `--restart`. The app must have been launched with `--remote-debugging-port=19342`; the installer verifies that connection belongs to its process. It refuses dirty native editors, external child processes, custom profiles and ambiguous client instances. It preserves a private rollback bundle and checks restored tabs, saved conversation drafts and provider identities. An incomplete restoration is reported as pending verification.

`python3 integration/install.py --check` only checks integrity. The installer never repairs hashes to bless mixed files. Never copy a newer extension or core into a running application, and never restart the shared service while provider runs are active.

## Checks

Run `pnpm run compile-client` in `vscode/` before the extension tests; their native IPC checks load development modules from `vscode/out`. Packaging alone writes different output directories.

- `node --test integration/extension/test/*.test.cjs`
- In `integration/ui/`: `npm test`
- `python3 integration/qa/test_install_guard.py`

These source tests complement native interaction checks. They do not prove provider authentication, remote write support or the state of a particular user's open app. Official proprietary extensions and Microsoft services have separate compatibility requirements.

## Install after agents stop

Run `python3 integration/idle_install.py enable` once on the Mac. After signing and verifying a release in its own directory, queue it with `python3 integration/idle_install.py queue "/absolute/path/Library Code.app" REVIEWED_BUNDLE_SHA256 REVIEWED_EXTENSION_SOURCE_HASH`. The launch agent checks once a minute. It checks the running service and every run journal, then invokes the same guarded installer. A run defers installation only if a backend restart would interrupt it: remote (ssh) runs, direct-child providers and runs whose provider identity cannot be verified. Local runs owned by `provider_host.py` keep running and are reattached by the restarted backend; the hook verifies each one afterwards. Agents outside the Library are not affected and do not defer it. Library Code in the foreground does. Read `output/idle-install/pending.json` for the current reason and `last-install.json` for the installation receipt.

For a desktop-only release, add `--when-app-closed` to install as soon as Library Code has quit. This mode leaves the chat backend and provider processes running. It cannot be combined with `--refresh-backend`.

For a release that also changes the running Python backend, add `--refresh-backend` when queueing it. The hook records the backend source hash, waits for the same idle checks, and signals the launchd service once. It verifies the replacement service before proceeding with the desktop install.
