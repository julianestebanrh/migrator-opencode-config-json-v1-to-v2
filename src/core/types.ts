export type Obj = Record<string, unknown>;

export type ValueSource = "v1" | "v2";
export type ConflictChoices = ReadonlyMap<string, ValueSource>;

export interface ValueConflict {
  id: string;
  path: readonly string[];
  v1: unknown;
  v2: unknown;
  selected: ValueSource;
  origin: string;
}

export interface MigrationOptions {
  /**
   * V1 asks before touching paths outside the project; V2 allows them by default.
   * When enabled, an `external_directory: ask` rule is prepended to keep V1 behavior.
   */
  keepExternalDirectoryAsk: boolean;
  /**
   * Todos are on in V1 and off by default in V2. When enabled, `experimental.todo`
   * is set to `true` (an experimental flag that may change in a future release).
   */
  keepTodos: boolean;
}

export const DEFAULT_OPTIONS: MigrationOptions = {
  keepExternalDirectoryAsk: true,
  keepTodos: false,
};

export interface Change {
  /** Config path (dot notation) the change applies to. */
  path: string;
  /** Short stable rule identifier, e.g. `permissions`. */
  rule: string;
  message: string;
}

export type Severity = "warn" | "info";

export interface Notice {
  path: string;
  severity: Severity;
  code: string;
  message: string;
}

export interface ParseIssue {
  message: string;
  line: number;
  column: number;
}

export type MigrationResult =
  | {
      ok: true;
      /** Final V2 config text (2-space JSON). */
      output: string;
      /** Source config re-serialized the same way, used as the diff baseline. */
      baseline: string;
      changes: Change[];
      notices: Notice[];
      conflicts: ValueConflict[];
      /** True when the input had no V1-only syntax to convert. */
      alreadyCompatible: boolean;
    }
  | { ok: false; errors: ParseIssue[] };
