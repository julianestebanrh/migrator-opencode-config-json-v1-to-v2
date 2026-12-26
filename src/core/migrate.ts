import { SyntaxKind, createScanner, parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import { migrateAgents } from "./rules/agents";
import { migrateCommands } from "./rules/commands";
import { migrateMcp } from "./rules/mcp";
import { decidesExternalDirectory, migrateTopLevelPermissions } from "./rules/permissions";
import { migrateProviders } from "./rules/providers";
import {
  addInformationalNotices,
  cleanExperimental,
  migrateCompaction,
  migratePlugins,
  migrateRenames,
  migrateSkills,
  migrateTopLevel,
} from "./rules/simple";
import { DEFAULT_OPTIONS, type ConflictChoices, type MigrationOptions, type MigrationResult, type Obj, type ParseIssue } from "./types";
import { Ctx, deepClone, isObj } from "./util";

const stringify = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function locate(text: string, offset: number): Pick<ParseIssue, "line" | "column"> {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - (before.lastIndexOf("\n") + 1) + 1 };
}

function hasComments(text: string): boolean {
  const scanner = createScanner(text, false);
  for (let t = scanner.scan(); t !== SyntaxKind.EOF; t = scanner.scan()) {
    if (t === SyntaxKind.LineCommentTrivia || t === SyntaxKind.BlockCommentTrivia) return true;
  }
  return false;
}

/**
 * Migrates an `opencode.json(c)` document from the V1 format to the native V2
 * format, following https://opencode.ai/docs/migrate-v1.
 *
 * The function is pure and idempotent: V2 output migrates to itself with no changes.
 */
export function migrateConfig(text: string, options: Partial<MigrationOptions> = {}, choices?: ConflictChoices): MigrationResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const errors: ParseError[] = [];
  const parsed: unknown = parse(source, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    return {
      ok: false,
      errors: errors.map((e) => ({
        message: printParseErrorCode(e.error),
        ...locate(source, e.offset),
      })),
    };
  }
  if (!isObj(parsed)) {
    return { ok: false, errors: [{ message: "The configuration root must be a JSON object.", line: 1, column: 1 }] };
  }

  const baseline = stringify(parsed);
  const defaults = convert(parsed, opts);
  const conflicts = defaults.ctx.conflicts;
  const overrides = new Map<string, unknown>();
  for (const conflict of conflicts) {
    if (choices?.get(conflict.id) !== "v1") continue;
    conflict.selected = "v1";
    overrides.set(conflict.id, conflict.v1);
  }
  // Discover the choices without overrides so a selection cannot change either
  // value shown in Review or introduce a new, cumulative conversion.
  const { cfg, ctx } = overrides.size ? convert(parsed, opts, overrides) : defaults;

  // Field removals only produce warnings, so detect a migration by comparing against the baseline.
  const migrated = stringify(cfg) !== baseline;
  if (migrated) preserveV1Behavior(cfg, ctx);
  addInformationalNotices(cfg, ctx);

  if (migrated && hasComments(source)) {
    ctx.warn("", "comments-dropped", "Comments are not preserved in the migrated file. Keep the original as a reference.");
  }

  return {
    ok: true,
    output: migrated ? stringify(cfg) : baseline,
    baseline,
    changes: ctx.changes,
    notices: ctx.notices,
    conflicts,
    alreadyCompatible: !migrated,
  };
}

function convert(parsed: Obj, opts: MigrationOptions, overrides?: ReadonlyMap<string, unknown>) {
  const cfg = deepClone(parsed);
  const ctx = new Ctx(opts, overrides);
  migrateRenames(cfg, ctx);
  migrateTopLevelPermissions(cfg, ctx);
  migrateAgents(cfg, ctx);
  migrateCommands(cfg, ctx);
  migrateMcp(cfg, ctx);
  migrateProviders(cfg, ctx);
  migrateSkills(cfg, ctx);
  migratePlugins(cfg, ctx);
  migrateCompaction(cfg, ctx);
  migrateTopLevel(cfg, ctx);
  cleanExperimental(cfg, ctx);
  return { cfg, ctx };
}

/** Optional rules that keep V1 runtime behavior where V2 changed its defaults. */
function preserveV1Behavior(cfg: Obj, ctx: Ctx) {
  if (ctx.opts.keepExternalDirectoryAsk) {
    const rules = Array.isArray(cfg.permissions) ? cfg.permissions : [];
    if (!decidesExternalDirectory(rules)) {
      // Prepended so every rule the user wrote still overrides it ("last match wins").
      cfg.permissions = [{ action: "external_directory", resource: "*", effect: "ask" }, ...rules];
      ctx.change(
        "permissions",
        "preserve-behavior",
        "Added an `external_directory: ask` rule. V1 asked before leaving the project; V2 allows it by default.",
      );
    }
  }
  if (ctx.opts.keepTodos) {
    const exp: Obj = isObj(cfg.experimental) ? cfg.experimental : {};
    if (!("todo" in exp)) {
      exp.todo = true;
      cfg.experimental = exp;
      ctx.change("experimental.todo", "preserve-behavior", "Set `experimental.todo: true`. Todos are on in V1 and off by default in V2.");
    }
  }
}
