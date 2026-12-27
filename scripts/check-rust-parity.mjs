import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = process.argv[2];
const oracle = process.argv[3];
if (!cli) {
  console.error("Usage: node scripts/check-rust-parity.mjs <native-migration-cli> [baseline-cli]");
  process.exit(2);
}

const temp = mkdtempSync(join(tmpdir(), "opencode-rust-parity-"));
try {
  mkdirSync(join(temp, "tests"));
  mkdirSync(join(temp, "src", "core"), { recursive: true });
  for (const name of readdirSync(join(project, "tests")).filter((name) => name.endsWith(".test.ts"))) {
    cpSync(join(project, "tests", name), join(temp, "tests", name));
  }
  for (const name of ["types.ts", "diff.ts"]) {
    cpSync(join(project, "src", "core", name), join(temp, "src", "core", name));
  }
  symlinkSync(join(project, "node_modules"), join(temp, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(temp, "src", "core", "migrate.ts"), `
import { deepStrictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import type { ConflictChoices, MigrationOptions, MigrationResult } from "./types";
export function migrateConfig(text: string, options: Partial<MigrationOptions> = {}, choices?: ConflictChoices): MigrationResult {
  const input = {
    input: JSON.stringify({ text, options, choices: Object.fromEntries(choices ?? []) }),
    encoding: "utf8" as const,
    maxBuffer: 16 * 1024 * 1024,
  };
  const response = JSON.parse(execFileSync(${JSON.stringify(resolve(cli))}, [], input));
  const oracle = ${JSON.stringify(oracle ? resolve(oracle) : "")};
  if (oracle) deepStrictEqual(response, JSON.parse(execFileSync(oracle, [], input)));
  return response;
}
`);
  const runner = join(project, "node_modules", "vitest", "vitest.mjs");
  const result = spawnSync(process.execPath, [runner, "run", "--no-cache", "--root", temp], {
    cwd: temp,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
