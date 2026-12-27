import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const renderer = "dist/tauri";
await rm(renderer, { recursive: true, force: true });
await mkdir(renderer, { recursive: true });
await Promise.all([
  build({
    entryPoints: ["src/renderer/renderer.ts"],
    outfile: `${renderer}/renderer.js`,
    bundle: true,
    minify: true,
    target: "es2022",
    platform: "browser",
    format: "iife",
    logLevel: "info",
  }),
  cp("src/renderer/index.html", `${renderer}/index.html`),
  cp("src/renderer/styles.css", `${renderer}/styles.css`),
]);
