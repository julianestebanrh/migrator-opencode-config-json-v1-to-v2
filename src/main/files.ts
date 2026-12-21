import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LoadedFile } from "../shared/ipc";

/** Config files are tiny; refusing large files avoids loading something that is not a config. */
export const MAX_BYTES = 5 * 1024 * 1024;

const CONFIG_EXT = new Set([".json", ".jsonc"]);

export async function readConfigFile(filePath: unknown): Promise<LoadedFile> {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    throw new Error("Invalid file path.");
  }
  if (!CONFIG_EXT.has(path.extname(filePath).toLowerCase())) {
    throw new Error("Only .json and .jsonc files can be opened.");
  }
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error("That path is not a file.");
  if (stat.size > MAX_BYTES) throw new Error("The file is larger than 5 MB, which is not an OpenCode config.");
  return { path: filePath, name: path.basename(filePath), text: await fs.readFile(filePath, "utf8") };
}

/** Global config locations from the official docs: `~/.config/opencode/opencode.json(c)`. */
export async function findGlobalConfigs(): Promise<LoadedFile[]> {
  const dir = path.join(os.homedir(), ".config", "opencode");
  const found: LoadedFile[] = [];
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    try {
      found.push(await readConfigFile(path.join(dir, name)));
    } catch {
      // Missing or unreadable files are simply not offered.
    }
  }
  return found;
}

/**
 * Suggests `<name>.v2<ext>` next to the source. V1 and V2 read the same locations, and the
 * official guide warns against pointing V1 at a file converted to the native V2 shape.
 */
export function suggestOutputPath(sourcePath?: string): string {
  if (!sourcePath) return path.join(os.homedir(), "opencode.v2.jsonc");
  const { dir, name, ext } = path.parse(sourcePath);
  return path.join(dir, `${name.replace(/\.v2$/, "")}.v2${ext || ".jsonc"}`);
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes `content` atomically. An existing target is first copied to a `.v1.bak`
 * sibling so a migration can never destroy the only copy of a V1 config.
 */
export async function writeWithBackup(target: string, content: string): Promise<{ backupPath?: string }> {
  let backupPath: string | undefined;
  if (await exists(target)) {
    backupPath = `${target}.v1.bak`;
    if (await exists(backupPath)) backupPath = `${target}.v1.${Date.now()}.bak`;
    await fs.copyFile(target, backupPath);
  }
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
  return { backupPath };
}
