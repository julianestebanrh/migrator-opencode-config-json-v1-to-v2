# OpenCode Config Migrator

Desktop app (macOS and Windows) that migrates an `opencode.json(c)` from the **V1** format to the
**native V2** format. Every rule comes from the official guide,
[Migrate from V1](https://opencode.ai/docs/migrate-v1), and the guide's own examples are the test fixtures.

Open or paste a V1 or mixed V1/V2 config and the result updates live:

- **Review** lists every change as `old → new` key chips, and separates what *needs attention*
  (removed fields, manual follow-ups) from what was converted.
- **V2 config** is the output, ready to copy or save.
- **Diff** shows what changed against your original. When a multiline string changes at the same
  property, its decoded line changes appear separately from the JSON overview, with two lines of context.
  The overview summarizes multiline strings, including added or removed values; **V2 config** shows the full output.

Saving suggests `<name>.v2.json(c)` next to the original. Overwriting an existing file first keeps a
`.v1.bak` copy. Nothing leaves your machine: the app makes no network requests.

## Install and use

1. Download the matching installer from the [latest release](https://github.com/julianestebanrh/migrator-opencode-config-json-v1-to-v2/releases/latest).
   - **Mac Apple Silicon:** open the arm64 DMG and drag the app to **Applications**.
   - **Mac Intel:** use the x64 DMG and follow the same steps.
   - **Windows x64:** run the x64 setup EXE. Windows may need to install the WebView2 runtime if it isn't already available.
2. Open a V1 or mixed V1/V2 config with **Open file**, drag it into the app, or paste its contents.
3. In **Review**, confirm changes and choose the values to keep. **V2** is the default. Any selected V1 value still uses the V2 property name.
4. Check **Diff**, then choose **Save as…**. Keep the original until you've tested the V2 config in OpenCode.

The Mac builds are ad-hoc signed, not notarized. Windows installers are unsigned.
The app migrates configurations locally; the Windows installer may need internet access to install WebView2.

## Rust and Electron versions

Version **0.1.4** is the first release built with Rust and Tauri. The interface
still uses TypeScript, HTML and CSS, but the packaged app no longer embeds
Electron or Chromium. See [Architecture](docs/architecture.md) for the project
structure and [Benchmarks](docs/rust-tauri-benchmark.md) for size, startup and
migration timings measured separately.

New work goes to `main`. The former Electron default branch is preserved as
`legacy/electron`. The last published Electron version is
[v0.1.3](https://github.com/julianestebanrh/migrator-opencode-config-json-v1-to-v2/releases/tag/v0.1.3);
use tag `v0.1.3` to build that exact version.

## What it converts

| V1 | V2 |
| --- | --- |
| `permission` + `tools` | one ordered `permissions` array (`bash`→`shell`, `task`→`subagent`, `write`/`patch`→`edit`) |
| `agent`, `mode` | `agents` (`prompt`→`system`, `disable`→`disabled`, `maxSteps`→`steps`, `variant` joined as `model#variant`) |
| `command` | `commands` (`subtask`→`subagent`, `variant` joined into `model`) |
| `mcp.<name>` | `mcp.servers.<name>` (`enabled`→`disabled`, `timeout`→`{catalog, execution}`, snake_case OAuth fields) |
| `experimental.mcp_timeout` | `mcp.timeout.catalog` and `mcp.timeout.execution` |
| `provider` | `providers` (`npm`→`package` with `aisdk:`, `api`→`settings.baseURL`, `options`→`settings`/`headers`/`compatibility`) |
| provider models | `id`→`modelID`, `tool_call`/`modalities`→`capabilities`, `status: deprecated`→`disabled`, `cost.cache_*`→`cost.cache`, variants object→array |
| `compaction.preserve_recent_tokens`, `reserved` | `compaction.keep.tokens`, `compaction.buffer` |
| `skills.paths` + `skills.urls` | one `skills` array |
| `plugin` | `plugins` (`[name, options]` → `{ package, options }`) |
| `snapshot`, `attachment`, `reference` | `snapshots`, `media`, `references` |
| `autoupdate`, `autoshare`, `small_model`, `subagent_depth` | `update`, `share`, `agents.title.model`, `experimental.subagent_depth` |
| `azure-cognitive-services`, `google-vertex-anthropic` | `azure`, `google-vertex` |

Fields V2 ignores (`logLevel`, `server`, agent `temperature`/`top_p`/`options`, `compaction.tail_turns`/`prune`,
several experimental and model fields, …) are removed **with a warning that carries the old value**.
Fields that keep the same shape (`model`, `shell`, `watcher`, `formatter`, `instructions`, …) pass through untouched.

Behavior-preserving options (on the left pane, only applied when the file actually needed migrating):

- **Ask before leaving the project** prepends an `external_directory: ask` fallback unless there is already an all-paths rule. Later per-path exceptions still apply. V1 asks, V2 allows by default.
- **Keep the todo tool on** sets the experimental `experimental.todo` flag (off by default in V2).

## Guarantees and limits

- **Idempotent.** Migrating the output again changes nothing, and a config that already works in V2 is reported as such.
- **Mixed configs.** The migrator converts legacy fields, then fills gaps in the matching V2 objects. When both versions set the same value, the V2 setting wins regardless of key order. Unrelated settings stay in place.
- **Value choices.** In Review, compare conflicting values after conversion and choose V1 or V2 for each property. Multiline strings show changed lines with context and a V1 or V2 label on each changed line. Expand **Show full values** to read either complete value. V2 is selected by default; selecting V1 still uses the V2 property name. The V2 config and Diff tabs update before saving. For ordered permissions, you choose the effect of a matching action and resource, not the rule order.
- **Ordered permissions.** Tool defaults come first, then explicit V1 rules, then the V2 rules in their original order. A legacy rule is removed only when a later rule with the same action and resource covers every match. A wildcard allow does not always replace an earlier denial. This applies to global and per-agent rules.
- **Lists with IDs.** Plugins and model variants are merged by package and variant ID, respectively. For other lists, an existing native list is kept unless the migration has a specific rule for that list.
- **MCP transport conflicts.** If versions disagree on a server's transport, the native transport is kept. Only shared settings such as timeouts can be carried over, and the review shows a warning.
- **Comments are not preserved.** Input may be JSONC (comments, trailing commas); output is plain JSON. The app warns when comments were dropped.
- **Scope is `opencode.json(c)`.** Markdown agents, commands and skills keep working in V2 without changes, so they are not rewritten.
- **Plugins cannot be converted.** The entry is renamed, but V1 plugin code does not run in V2 and must be ported by hand.
- **Terminal settings** (`theme`, `keybinds`, `tui`) are left untouched; V2 imports your global `tui.json` into `cli.json` by itself.

## Develop

The desktop application uses Tauri 2 and the Rust migration core in `rust-core`.
The webview renders the review and diff; native dialogs select files, and Rust handles
reading, backups, saving and clipboard writes. The app makes no network requests.

Install Rust, the platform's Tauri prerequisites, Node.js and pnpm, then:

```bash
pnpm install --frozen-lockfile
pnpm test                         # TypeScript baseline and renderer tests
pnpm typecheck
pnpm build                        # build the frontend for native Cargo tests
cargo test --manifest-path rust-core/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
pnpm start                        # build the webview and open the desktop app
```

The TypeScript engine in `src/core` remains a regression oracle for the Rust port.
The Tauri renderer bundle excludes the TypeScript engine. The original Electron
application can be built from the immutable v0.1.3 checkout for comparisons.
See the [benchmark and compatibility report](docs/rust-tauri-benchmark.md) for
measured results and remaining release checks.

## Package

```bash
pnpm dist:tauri                   # native bundles for the host platform
```

Build on the target platform using the Tauri bundler. Generated installers are under
`src-tauri/target/release/bundle` by default. Signing and distribution are separate
steps; unsigned builds may trigger operating-system warnings. No publication is
performed by these commands.

## License

[MIT](LICENSE). Third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
