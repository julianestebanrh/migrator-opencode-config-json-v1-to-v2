# Third-party notices

OpenCode Config Migrator is released under the [MIT License](LICENSE). It bundles or depends on the components
below, each under its own license. The full license texts are in the upstream repositories linked here.

## Bundled into the app code

| Component | License | Copyright | Upstream |
|---|---|---|---|
| jsonc-parser 3.3.1 | MIT | Microsoft Corporation | https://github.com/microsoft/node-jsonc-parser |

## Runtime shipped inside the installers

| Component | License | Upstream |
|---|---|---|
| Electron | MIT | https://github.com/electron/electron |
| Chromium and its dependencies | BSD-style and others | See `LICENSES.chromium.html` inside the app bundle |

Electron's `LICENSE.electron.txt` and `LICENSES.chromium.html` are included in every packaged app.

## Build and test tooling (not shipped)

TypeScript, esbuild, Vitest and electron-builder, all MIT.

## Not affiliated

This is an independent tool. OpenCode is a project of its own authors; its documentation at
https://opencode.ai/docs/migrate-v1 is the source of the migration rules.
