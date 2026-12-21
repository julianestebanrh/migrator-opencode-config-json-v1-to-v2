/** Contract between the sandboxed renderer and the main process. */

export interface LoadedFile {
  path: string;
  name: string;
  text: string;
}

export type OpenResult =
  | { ok: true; file: LoadedFile }
  | { ok: true; canceled: true }
  | { ok: false; error: string };

export type SaveResult =
  | { ok: true; path: string; backupPath?: string }
  | { ok: true; canceled: true }
  | { ok: false; error: string };

export interface SaveRequest {
  content: string;
  /** Path of the file being migrated, used to suggest a name and folder. */
  sourcePath?: string;
}

export interface MigratorApi {
  openFile(): Promise<OpenResult>;
  readFile(path: string): Promise<OpenResult>;
  globalConfigs(): Promise<LoadedFile[]>;
  saveFile(request: SaveRequest): Promise<SaveResult>;
  /** Resolves the real path of a dropped `File`. */
  pathForFile(file: File): string;
  platform: string;
}

export const CHANNELS = {
  open: "file:open",
  read: "file:read",
  global: "file:global",
  save: "file:save",
} as const;
