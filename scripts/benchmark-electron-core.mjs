import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workloads = [10, 250].map((agents) => {
  const agent = {};
  const nativeAgents = {};
  for (let i = 0; i < agents; i++) {
    agent[`agent-${i}`] = { prompt: `synthetic legacy prompt ${i}`, description: "fixture for baseline" };
    nativeAgents[`agent-${i}`] = { system: `synthetic native prompt ${i}` };
  }
  return {
    agents,
    text: JSON.stringify({
      agent,
      agents: nativeAgents,
      permission: { bash: "ask" },
      permissions: [{ action: "shell", resource: "*", effect: "deny" }],
    }),
    expectedConflicts: agents + 1,
  };
});

if (process.argv[2] === "--fixtures") {
  console.log(JSON.stringify(workloads));
} else {
  const baseline = resolve(process.argv[2] ?? project);
  const temp = mkdtempSync(join(tmpdir(), "opencode-engine-benchmark-"));
  try {
    const bundled = join(temp, "migrate.cjs");
    const { build } = createRequire(join(baseline, "package.json"))("esbuild");
    await build({
      absWorkingDir: baseline,
      entryPoints: ["src/core/migrate.ts"],
      bundle: true,
      platform: "node",
      format: "cjs",
      alias: { "jsonc-parser": join(baseline, "node_modules", "jsonc-parser", "lib", "esm", "main.js") },
      outfile: bundled,
    });
    // Import after bundling so startup and loading are not included in the timings.
    const { migrateConfig } = (await import(pathToFileURL(bundled).href)).default;
    for (const { agents, text, expectedConflicts } of workloads) {
      const times = [];
      for (let i = 0; i < 330; i++) {
        const start = performance.now();
        const result = migrateConfig(text);
        const elapsed = performance.now() - start;
        if (!result.ok || result.conflicts.length !== expectedConflicts) throw new Error("Fixture mismatch");
        if (i >= 30) times.push(elapsed);
      }
      times.sort((a, b) => a - b);
      console.log(JSON.stringify({
        agents, bytes: Buffer.byteLength(text), warmup: 30, iterations: times.length,
        medianMs: +times[150].toFixed(3), p95Ms: +times[284].toFixed(3),
      }));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
