#!/usr/bin/env bash
# Starts the dev build in an isolated profile through the hidden-launch guard (integration/qa/hidden-app.cjs).
set -euo pipefail
EXPERIMENT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_VERSION="$(cat "$EXPERIMENT_ROOT/vscode/.nvmrc")"
export PATH="$EXPERIMENT_ROOT/output/toolchain/node-v$NODE_VERSION-darwin-arm64/bin:$EXPERIMENT_ROOT/output/toolchain/pnpm/node_modules/.bin:$PATH"
cd "$EXPERIMENT_ROOT/vscode"
NAME="$(node -p "require('./product.json').nameLong")"
export NODE_ENV=development VSCODE_DEV=1 VSCODE_CLI=1 ELECTRON_ENABLE_STACK_DUMPING=1 ELECTRON_ENABLE_LOGGING=1
exec node "$EXPERIMENT_ROOT/integration/qa/hidden-app.cjs" "$EXPERIMENT_ROOT/vscode/.build/electron/$NAME.app" "$EXPERIMENT_ROOT/vscode" --disable-extension=vscode.vscode-api-tests --user-data-dir "$EXPERIMENT_ROOT/output/library-profile" --extensions-dir "$EXPERIMENT_ROOT/output/library-extensions" --disable-extension GitHub.copilot-chat --skip-welcome --skip-release-notes "$@"
