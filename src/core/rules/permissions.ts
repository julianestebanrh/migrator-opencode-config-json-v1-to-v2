import type { Obj } from "../types";
import { Ctx, isObj, isStr, join } from "../util";

export interface Rule {
  action: string;
  resource: string;
  effect: "allow" | "deny" | "ask";
}

/** V1 action/tool names that V2 renamed or merged. */
const ACTION_MAP: Record<string, string> = {
  bash: "shell",
  task: "subagent",
  write: "edit",
  patch: "edit",
  multiedit: "edit",
};

/** Actions that are not V2 permission actions at all. */
const UNSUPPORTED_ACTIONS = new Set(["doom_loop", "lsp"]);

const EFFECTS = new Set(["allow", "deny", "ask"]);

export const mapAction = (name: string): string => ACTION_MAP[name] ?? name;

/**
 * Converts V1 `permission` (effects grouped by tool) and `tools` (boolean per tool)
 * into one ordered V2 rule list. `permission` rules come first; a `tools` entry is
 * appended only when `permission` does not already decide that action, because an
 * explicit `permission` entry wins over `tools` in V1.
 */
export function convertPermissions(
  input: { tools?: unknown; permission?: unknown },
  ctx: Ctx,
  path: string,
): Rule[] {
  const rules: Rule[] = [];

  const perm = input.permission;
  if (isStr(perm)) {
    pushRule(rules, "*", "*", perm, ctx, join(path, "permission"));
  } else if (isObj(perm)) {
    for (const [name, value] of Object.entries(perm)) {
      const p = join(path, `permission.${name}`);
      if (isStr(value)) {
        pushRule(rules, name, "*", value, ctx, p);
      } else if (isObj(value)) {
        for (const [pattern, effect] of Object.entries(value)) {
          pushRule(rules, name, pattern, effect, ctx, `${p}.${pattern}`);
        }
      } else {
        ctx.warn(p, "permission-invalid", "Expected an effect string or a pattern map; entry skipped.");
      }
    }
  } else if (perm !== undefined) {
    ctx.warn(join(path, "permission"), "permission-invalid", "Unsupported value; it was skipped.");
  }

  if (input.tools === undefined) return rules;
  if (!isObj(input.tools)) {
    ctx.warn(join(path, "tools"), "tools-invalid", "`tools` is not an object; it was skipped.");
    return rules;
  }
  const decided = new Set(rules.map((r) => r.action));
  for (const [name, enabled] of Object.entries(input.tools)) {
    const tp = join(path, `tools.${name}`);
    if (typeof enabled !== "boolean") {
      ctx.warn(tp, "tools-invalid", "Expected a boolean; entry skipped.");
    } else if (!decided.has(mapAction(name))) {
      pushRule(rules, name, "*", enabled ? "allow" : "deny", ctx, tp);
    }
  }
  return rules;
}

function pushRule(
  rules: Rule[],
  rawAction: string,
  resource: string,
  effect: unknown,
  ctx: Ctx,
  path: string,
) {
  if (UNSUPPORTED_ACTIONS.has(rawAction)) {
    ctx.warn(path, "permission-action-removed", `\`${rawAction}\` is not a V2 permission action; the rule was dropped.`);
    return;
  }
  if (!isStr(effect) || !EFFECTS.has(effect)) {
    ctx.warn(path, "permission-invalid", `Invalid effect ${JSON.stringify(effect)}; the rule was skipped.`);
    return;
  }
  rules.push({ action: mapAction(rawAction), resource, effect: effect as Rule["effect"] });
}

export const isRule = (v: unknown): v is Rule =>
  isObj(v) && isStr(v.action) && isStr(v.resource) && isStr(v.effect);

/** True when an ordered rule list already decides `external_directory` (or everything via `*`). */
export const decidesExternalDirectory = (rules: unknown[]): boolean =>
  rules.some((r) => isObj(r) && (r.action === "external_directory" || r.action === "*"));

export type { Obj };

/** Top-level V1 `permission` + `tools` become one ordered `permissions` array. */
export function migrateTopLevelPermissions(cfg: Obj, ctx: Ctx) {
  const first = Object.keys(cfg).find((k) => k === "permission" || k === "tools");
  if (!first) return;

  const rules = convertPermissions({ tools: cfg.tools, permission: cfg.permission }, ctx, "");
  const other = first === "permission" ? "tools" : "permission";
  const hadOther = other in cfg;
  delete cfg[other];

  const existing = cfg.permissions;
  const merged = Array.isArray(existing) ? [...rules, ...existing] : rules;
  if (merged.length === 0) {
    delete cfg[first];
    ctx.change(first, "permissions", `Removed empty \`${first}\``);
    return;
  }
  if (first in cfg) {
    // Keep the position of the first V1 key, unless a native V2 `permissions` already exists.
    const entries = Object.entries(cfg);
    for (const k of Object.keys(cfg)) delete cfg[k];
    for (const [k, v] of entries) {
      if (k === first) {
        if (!("permissions" in cfg)) cfg.permissions = merged;
      } else if (k === "permissions") cfg.permissions = merged;
      else cfg[k] = v;
    }
  }
  ctx.change(
    first,
    "permissions",
    `${hadOther ? "`permission` and `tools` merged into" : `\`${first}\` converted to`} an ordered \`permissions\` array (${rules.length} rule${rules.length === 1 ? "" : "s"})`,
  );
}
