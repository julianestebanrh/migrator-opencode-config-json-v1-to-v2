import type { MigrationOptions, MigrationResult, ValueSource } from "../core/types";
import type { OpenResult, SaveRequest, SaveResult } from "../shared/ipc";

export interface Platform {
  migrate(text: string, options: MigrationOptions, choices: ReadonlyMap<string, ValueSource>): Promise<MigrationResult>;
  openFile(): Promise<OpenResult>;
  hasGlobal(): Promise<boolean>;
  openGlobal(): Promise<OpenResult>;
  readDrop(file: File): Promise<OpenResult> | undefined;
  onDrop(callback: (result: OpenResult) => void): void;
  saveFile(request: SaveRequest): Promise<SaveResult>;
  copy(text: string): Promise<void>;
}
