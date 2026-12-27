import type { OpenResult, SaveResult } from "../shared/ipc";
import type { MigrationResult } from "../core/types";
import type { Platform } from "./platform.types";

interface TauriGlobal {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, callback: (event: { payload: T }) => void): Promise<unknown> };
}

declare global {
  interface Window { __TAURI__: TauriGlobal }
}

const invoke = <T>(command: string, args?: Record<string, unknown>) => window.__TAURI__.core.invoke<T>(command, args);

export const platform: Platform = {
  migrate: (text, options, choices) => invoke<MigrationResult>("migrate_config", {
    text, options, choices: Object.fromEntries(choices),
  }),
  openFile: () => invoke<OpenResult>("open_file"),
  hasGlobal: () => invoke<boolean>("has_global"),
  openGlobal: () => invoke<OpenResult>("open_global"),
  // Native webview drag events carry OS paths directly to Rust, not to the renderer.
  readDrop: () => undefined,
  onDrop(callback) {
    void window.__TAURI__.event.listen<OpenResult>("config-drop", (event) => callback(event.payload));
  },
  saveFile: (request) => invoke<SaveResult>("save_file", { request }),
  copy: (text) => invoke<void>("copy_text", { text }),
};
