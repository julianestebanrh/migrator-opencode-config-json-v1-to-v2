# Architecture

OpenCode Config Migrator is an offline desktop app. Tauri hosts the existing
HTML/CSS/TypeScript interface in the system webview. Rust performs migration
and native file operations; the UI presents the results and lets the user
resolve conflicts.

## Follow a migration

1. **Load input.** Paste JSON/JSONC, open a file, drop it onto the app, or select
   the detected global config. Native commands handle files and dialogs. The
   renderer sends the editable text, behavior options and conflict choices
   over local Tauri IPC.
2. **Convert in Rust.** The core parses the text, runs ordered migration rules,
   discovers conflicts, and blends missing legacy fields into the V2 structure.
   V2 wins by default. An explicit V1 selection is replayed using its stable
   conflict ID; permission choices change the effect without reordering the rules.
3. **Review the result.** Rust returns the normalized source and output, notices,
   changes and conflict metadata. The renderer discards stale responses and
   computes the visual line diff. Escaped standalone UTF-16 units are preserved
   over the wire even though Rust strings cannot store them directly.
4. **Save explicitly.** The native save dialog selects the destination. Rust
   creates a separate backup before replacing an existing regular file. It
   writes through a temporary file, then places the result at the destination.

## Directory map

| Path | Responsibility |
| --- | --- |
| [`rust-core/src/lib.rs`](../rust-core/src/lib.rs) | Pure migration engine: JSONC, normalization, rules and conflict replay. No filesystem operations. |
| [`rust-core/src/unicode.rs`](../rust-core/src/unicode.rs) | Preserves standalone Unicode escapes on the wire. |
| [`src-tauri/src/main.rs`](../src-tauri/src/main.rs) | Registers desktop commands and native events. |
| [`src-tauri/src/files.rs`](../src-tauri/src/files.rs) | File validation, size limits, suggested output names, backups and persistence. |
| [`src/renderer/`](../src/renderer/) | Editor, review cards, diff UI and the Tauri adapter. |
| [`src/core/`](../src/core/) and [`tests/`](../tests/) | TypeScript parity reference and shared presentation diff; the legacy converter is not bundled in Tauri. |
| [`scripts/`](../scripts/) | Frontend build, migration parity harness and benchmark helpers. |
| [`.github/workflows/build.yml`](../.github/workflows/build.yml) | Manual native build/test matrix; does not publish releases. |

## Verify changes

Run typecheck and Vitest for the renderer, then Cargo tests for the migration core
and the native shell. The fixture CLI and [parity adapter](../scripts/check-rust-parity.mjs)
run the existing migration fixtures against Rust. Use the manual workflow for
native builds on Apple Silicon, Intel Mac and Windows x64.

The Rust/Tauri implementation evolves on `main`. The previous Electron default
branch is preserved as `legacy/electron`; to build the last published Electron
version, check out tag `v0.1.3`. See the [migration measurements](rust-tauri-benchmark.md)
for download size, installed size, startup and engine timing as separate metrics.
