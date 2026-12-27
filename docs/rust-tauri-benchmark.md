# Rust/Tauri migration benchmark

The comparison uses Electron v0.1.3 (commit `9ccafdf`) as the baseline. Only synthetic configurations are used. Benchmark results do not authorize publication.

| Test | Baseline methodology |
| --- | --- |
| Download size | Actual installer byte count; compare the same OS and CPU architecture. On Windows record whether the installer includes an offline WebView2 runtime. |
| Installed size | Sum logical file sizes in the packaged application, excluding symlink targets that would be counted twice. Record physical allocation separately if applicable. |
| Startup | Launch the packaged executable from a fresh temporary profile. Record the first visible main window in five runs after one warm-up, sampled every 10 ms. This is not time-to-interactive. |
| Migration engine | Warm up 30 times and record 300 calls without starting a new process per call. Report median and p95 for the same generated JSONC-compatible input. No renderer, IPC, file reads or installer start-up are timed in this test. |
| Functional parity | Run the existing v0.1.3 test suite with requests forwarded to the native fixture CLI. Where possible compare the entire result to the v0.1.3 engine, not just parsed output. Separately smoke-test the packaged UI. |

## macOS Apple Silicon results

Both app bundles were ad-hoc signed. The release build of Electron came from the archived v0.1.3 source. For the table, both app bundles were packaged separately into local UDZO images with an Applications link using the same command. The original Electron packaging profile produced a 117,228,120-byte DMG; the normalized comparison below is not a comparison of the built-in installers.

| Metric | Electron v0.1.3 | Rust/Tauri preview |
| --- | ---: | ---: |
| Comparable local DMG | 128,047,535 B | 3,898,884 B |
| Application logical size | 261,164,995 B | 12,507,159 B |
| First visible window, median | 290.67 ms | 234.54 ms |
| Migration engine, 1,466 B, median / p95 | 0.038 / 0.073 ms | 0.0897 / 0.1027 ms |
| Migration engine, 35,426 B, median / p95 | 0.673 / 0.777 ms | 1.303 / 1.330 ms |

Electron engine timings used the packaged runtime (embedded Node v24.24.0). Rust was compiled in release mode. Indexed conflict deduplication and a standard JSON fast path reduced the larger Rust workload from roughly 2.16 ms to roughly 1.30 ms. The Rust engine is still slower than Electron's TypeScript engine on both samples. The shorter app start and smaller bundle are separate results.

## Compatibility and release status

- The existing 84 tests also pass against the Rust fixture CLI, with strict results compared to the v0.1.3 oracle. The native UI was exercised with synthetic text, V2 defaults, switching to V1, JSON/Diff refresh, and Save activation. Backup operations were exercised in temporary directories.
- The port rejects standalone escaped UTF-16 surrogate code units such as `\uD800` with a parsing error, where the old JavaScript engine accepted them. Valid pairs work; rejected input is not saved or silently altered. This remains a parity gap.
- Windows and Intel macOS packages and runtime benchmarks have not been run. The local macOS preview is not notarized. Do not publish this candidate as feature-complete.

## Reproduce the checks

- Use `node scripts/benchmark-electron-core.mjs --fixtures` for the shared workload data. Pass the path to an extracted v0.1.3 source tree with installed dependencies to run the baseline. Where available, run that script with the packaged Electron executable using `ELECTRON_RUN_AS_NODE=1`.
- Use `swift scripts/benchmark-macos-first-window.swift <executable> 5 --electron` with the baseline and omit `--electron` for the candidate.
- Use `node scripts/check-rust-parity.mjs <native-cli> [oracle-cli]` with the Rust command-line fixture runner. The optional oracle accepts the same JSON request on stdin and produces one JSON response.
