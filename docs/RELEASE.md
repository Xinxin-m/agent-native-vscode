# Repository layout and release checks

## Where files belong

| Directory or file | Contents |
| --- | --- |
| Root `README.md`, `LICENSE`, `THIRD-PARTY-LICENSES.txt` | Overview, license, and licenses of bundled dependencies |
| Root `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` | Instructions for coding agents and contributors |
| Root `install.sh`, `run.sh` | Small launchers for the application |
| `prompts/`, `agents/` | General agent rules and agent roles |
| `skills/` | Optional research writing and review skills |
| `desktop/` | Regular Library Code desktop source: integration code, pinned upstream patch, native additions and preserved upstream notices. The packager adds it from the sibling `library-code-oss` checkout through its `integration/export_source.py` allowlist |
| `scripts/` | Sanitized release packager |
| `scripts/harness/` | Agent harness scripts (metrics, scoreboard, sweep, hooks) and their tests |
| `app/*.py` | Cohesive local backend, broker, indexing pipeline, and provider adapters |
| `app/scripts/` | Optional installers and maintenance scripts (daily labeling, bundle pruning) |
| `app/skill/` | Helper skill that `install.sh` installs for coding agents |
| `app/project-map/` | Read-only project graph server and client |
| `app/workbench/src/` | Browser client source |
| `app/web/workbench/` | Current bundled browser client; ship referenced assets only |
| `app/vscode-library/` | VS Code extension source and vendored dependencies |
| `docs/` | Portable setup, operation, and release guides |
| `app/data/` | Private per-user state; only the example configuration is shareable |
| `app/output/` | Local reports, screenshots, and release archives; ignored |

Keep installed dependencies, caches, historical asset hashes, QA captures, and timestamped VSIX files out of the shared repository. README screenshots under `docs/screenshots/` use only synthetic data and receive a visual privacy check. Keep build products under ignored output/build directories.

The development machine may contain private requirement notes and QA reports. The release packager uses an explicit allowlist rather than copying that entire checkout.

## Produce a shareable release

1. Build the browser client from the locked dependencies.
2. Run `python3 scripts/package_workspace.py` from the root. It creates a new dated output directory and never overwrites a previous release.
3. Inspect `PACKAGE-INVENTORY.json` and `PRIVACY-SCAN.json` beside the archive; they are not part of the shipped tree. The scan fails the build and prints `file:line` for any hit of the private deny-list (`data/privacy-denylist.txt`, one term per line, case-insensitive whole words unless written `=Term` for an exact-case match, never shipped), personal home paths, emails, phone numbers, `.edu` hostnames or credential-shaped values. Then extract the archive into a new writable directory.
4. Confirm that `app/data/` contains only `config.example.json`. Exclude histories, account profiles, journals, logs, private screenshots, and personal configuration.
5. With a temporary home directory, create configuration and run `python3 app/pipeline.py --parse-only`. Confirm empty history is accepted without provider model calls.
6. Start the extracted server on an unused loopback port. Verify Workbench loads, accounts return a truthful empty/discovered state, and the Command Center loads and persists task decisions across restart. Stop only these test processes.
7. Build the VSIX in the extracted checkout. Exercise it with a mocked backend; do not send a paid message as release QA.
8. Review the final file list and secret scan before committing. Push only the extracted sanitized tree.

The scanner rejects credential-shaped values and unexpected home paths. Automated scanning cannot recognize every kind of private text; manual review remains part of release verification. Rebuild and recheck the package whenever implementation changes after review.

## Source changes

Preserve in-flight user work. Keep the previous browser build outside the shipped tree before replacing it. Use fixture data for tests and never restart a production broker with active runs. The browser and VS Code extension must keep accepted prompts and broker state consistent while preserving their own unsent drafts.
