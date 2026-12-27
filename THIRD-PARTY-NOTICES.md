# Third-party notices

OpenCode Config Migrator is released under the [MIT License](LICENSE).
Dependencies keep their own licenses. These license identifiers are from
the upstream package manifests.

## Rust and Tauri releases (v0.1.4 onward)

| Direct runtime component | Upstream license | Source |
| --- | --- | --- |
| Tauri | Apache-2.0 OR MIT | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| Tauri dialog and clipboard plugins | Apache-2.0 OR MIT | [tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| Serde and Serde JSON | MIT OR Apache-2.0 | [Serde](https://github.com/serde-rs/serde), [Serde JSON](https://github.com/serde-rs/json) |
| tempfile | MIT OR Apache-2.0 | [Stebalien/tempfile](https://github.com/Stebalien/tempfile) |

See the [desktop](src-tauri/Cargo.lock) and [core](rust-core/Cargo.lock) lockfiles
for exact Rust dependency versions, including transitive crates. The system webview
is provided separately by macOS or Windows. The app does not bundle Chromium or Electron.

The [pnpm lockfile](pnpm-lock.yaml) records frontend build and test tooling, including
TypeScript, esbuild, Vitest and the legacy jsonc-parser used by the parity reference.
The legacy TypeScript migration engine is not part of the Tauri renderer bundle.

## Electron releases (through v0.1.3)

The older Electron installers shipped Electron, Chromium and the Microsoft
jsonc-parser. See the [v0.1.3 notices](https://github.com/julianestebanrh/migrator-opencode-config-json-v1-to-v2/blob/v0.1.3/THIRD-PARTY-NOTICES.md)
and the notices included with those packaged apps.

## Not affiliated

This is an independent tool. The [OpenCode migration guide](https://opencode.ai/docs/migrate-v1)
is the reference for the conversion rules.
