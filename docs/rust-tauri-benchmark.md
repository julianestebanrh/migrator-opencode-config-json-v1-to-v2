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

Electron engine timings used the packaged runtime (embedded Node v24.24.0). Rust was compiled in release mode. Indexed conflict deduplication and a standard JSON fast path reduced the larger Rust workload from roughly 2.16 ms to roughly 1.30 ms. The Rust preview was still slower than Electron's TypeScript engine on both samples. The shorter app start and smaller bundle are separate results.

### Unicode correction and follow-up engine measurement

An additional pass skips numeric-key sorting for ordinary objects and reuses
the serialized output when the compatibility presets did not modify the config.
In five interleaved runs per release binary on the same Apple Silicon host,
the larger workload improved from **1.2422 ms to 1.1878 ms** (median of run
medians, **4.4%**). The smaller workload was **0.0619 ms vs 0.0597 ms** and
varied too much to draw a strong conclusion. Earlier bundle and launch numbers
refer to the original preview; they were not remeasured for this correction.

## Published installer sizes: v0.1.3 vs v0.1.4

These are the actual download sizes of the published assets, not installed sizes.
Installer packaging and compression differ between releases. Values in MB are decimal.

| Target | Electron v0.1.3 | Rust/Tauri v0.1.4 | Reduction |
| --- | ---: | ---: | ---: |
| Apple Silicon DMG | 117,228,058 B | 3,911,074 B | 96.7% |
| Mac Intel DMG | 124,573,304 B | 3,736,962 B | 97.0% |
| Windows x64 NSIS | 121,536,799 B | 2,307,812 B | 98.1% |

The Apple Silicon preview on this machine showed roughly **95% less installed
space** and a **19% shorter time to first window**. Startup was not remeasured
for the tagged release or on the other platforms. The Rust conversion
microbenchmark improved with optimization but remains slower than the
TypeScript engine for the tested workloads; startup and migration latency are
different measurements.

## Compatibility and release status

- The existing 84 tests also pass against the Rust fixture CLI, with strict results compared to the v0.1.3 oracle. The native UI was exercised with synthetic text, V2 defaults, switching to V1, JSON/Diff refresh, and Save activation. Backup operations were exercised in temporary directories.
- Standalone escaped UTF-16 code units such as `\uD800` now round-trip on the
  CLI-to-browser path. The correction was checked in 126 additional exact
  comparisons with v0.1.3, including valid pairs, private-use characters,
  diagnostics and conflict override replay. The Apple Silicon webview was
  exercised with synthetic conflicts containing standalone escapes.
- The [v0.1.4 run](https://github.com/julianestebanrh/migrator-opencode-config-json-v1-to-v2/actions/runs/52145226273)
  passed on native Windows x64 and Mac Intel. The hosted Apple Silicon job was
  still queued, so the published Apple Silicon DMG was built and tested locally
  from the same commit instead, and the queued job was cancelled.
- All three published installers passed integrity, architecture and version
  checks. The Mac apps are ad-hoc signed and not notarized. The Apple Silicon
  preview was manually opened and tested with Unicode; interactive installation
  or startup on Windows and Mac Intel was not tested.

## Engine optimization after v0.1.4 (unreleased)

The engine now moves owned JSON values through the merge and builds result
arrays directly, avoiding deep clones and reserialization. The existing
conversion order, conflict replay and Unicode wire format are unchanged.

Compared on the same Apple Silicon Mac using Electron 45.8.2 for the v0.1.3
TypeScript engine and release builds for both Rust binaries. The Rust
baseline is `456ea97`. Each engine ran nine times with rotating run order,
30 warm-up calls and 300 timed calls per workload. The table reports the
median of the nine per-run medians; lower is better.

| Synthetic mixed input | Electron v0.1.3 | Rust before | Rust after | Lower latency vs Electron |
| --- | ---: | ---: | ---: | ---: |
| 1,466 B (10 agents) | 0.0360 ms | 0.0597 ms | **0.0294 ms** | 18% |
| 35,426 B (250 agents) | 0.6490 ms | 1.1863 ms | **0.5584 ms** | 14% |

These tests time conversion only. They do not measure UI rendering, IPC,
installer size, startup, or performance on other hardware. The optimization
has not been released.

## Reproduce the checks

- Use `node scripts/benchmark-electron-core.mjs --fixtures` for the shared workload data. Pass the path to an extracted v0.1.3 source tree with installed dependencies to run the baseline. Where available, run that script with the packaged Electron executable using `ELECTRON_RUN_AS_NODE=1`.
- Use `swift scripts/benchmark-macos-first-window.swift <executable> 5 --electron` with the baseline and omit `--electron` for the candidate.
- Use `node scripts/check-rust-parity.mjs <native-cli> [oracle-cli]` with the Rust command-line fixture runner. The optional oracle accepts the same JSON request on stdin and produces one JSON response.
