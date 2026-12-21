import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--dev");
// A stray Yarn PnP manifest in an ancestor folder (e.g. ~/.pnp.cjs) makes esbuild ignore
// node_modules, so the only runtime-bundled dependency is aliased to an explicit file.
const alias = { "jsonc-parser": "./node_modules/jsonc-parser/lib/esm/main.js" };
const common = { alias, bundle: true, sourcemap: watch, minify: !watch, logLevel: "info", target: "es2022" };

await rm("dist", { recursive: true, force: true });
await mkdir("dist/renderer", { recursive: true });

await Promise.all([
  // Main and preload run in Node/Electron; `electron` itself is provided at runtime.
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main/main.js", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload/preload.js", platform: "node", format: "cjs", external: ["electron"] }),
  // The renderer bundles the pure migration core, so it needs no Node access.
  build({ ...common, entryPoints: ["src/renderer/renderer.ts"], outfile: "dist/renderer/renderer.js", platform: "browser", format: "iife" }),
  cp("src/renderer/index.html", "dist/renderer/index.html"),
  cp("src/renderer/styles.css", "dist/renderer/styles.css"),
]);
