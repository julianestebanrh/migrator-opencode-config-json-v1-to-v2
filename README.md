# OpenCode Config Migrator

Desktop app (macOS and Windows) that migrates an `opencode.json(c)` from the **V1** format to the
**native V2** format. Every rule comes from the official guide,
[Migrate from V1](https://opencode.ai/docs/migrate-v1), and the guide's own examples are the test fixtures.

Open or paste a V1 config and the result updates live:

- **Review** lists every change as `old → new` key chips, and separates what *needs attention*
  (removed fields, manual follow-ups) from what was converted.
- **V2 config** is the output, ready to copy or save.
- **Diff** shows exactly what changed against your original.

Saving suggests `<name>.v2.json(c)` next to the original. Overwriting an existing file first keeps a
`.v1.bak` copy. Nothing leaves your machine: the app makes no network requests.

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

- **Ask before leaving the project** prepends `external_directory: ask`. V1 asks, V2 allows by default.
- **Keep the todo tool on** sets the experimental `experimental.todo` flag (off by default in V2).

## Guarantees and limits

- **Idempotent.** Migrating the output again changes nothing, and a config that already works in V2 is reported as such.
- **One format per entry.** Like OpenCode itself, an agent, provider or model already written in V2 keys is left alone; on a V1/V2 conflict the V2 value wins.
- **Comments are not preserved.** Input may be JSONC (comments, trailing commas); output is plain JSON. The app warns when comments were dropped.
- **Scope is `opencode.json(c)`.** Markdown agents, commands and skills keep working in V2 without changes, so they are not rewritten.
- **Plugins cannot be converted.** The entry is renamed, but V1 plugin code does not run in V2 and must be ported by hand.
- **Terminal settings** (`theme`, `keybinds`, `tui`) are left untouched; V2 imports your global `tui.json` into `cli.json` by itself.

## Develop

```bash
npm install
npm test            # 64 tests on the migration engine
npm run typecheck
npm start           # build and open the app
```

The engine is pure TypeScript in `src/core` (no Electron imports) and is bundled into the renderer;
`src/main` only handles files and dialogs. The renderer is sandboxed with a strict CSP.

## Package

```bash
npm run dist:mac            # release/*.dmg (arm64 and x64)
npm run dist:win            # release/*-win-*.zip (portable, x64 and arm64)
npm run dist:win:installer  # release/*.exe (NSIS installer)
```

The NSIS installer needs `makensis`, which electron-builder ships as an x86_64 binary for macOS, so on
Apple Silicon without Rosetta build it with the manual GitHub Actions workflow
(`.github/workflows/build.yml`), which runs each platform on its own runner. The Windows zip needs no installer tooling.

Builds are **unsigned**. On macOS, right-click the app and choose Open the first time; on Windows,
SmartScreen shows a warning until the app is signed.

## License

[MIT](LICENSE). Third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
