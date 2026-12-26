import type { Obj } from "../types";
import { Ctx, isObj, isStr, join, rekey } from "../util";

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
const selector = (rule: Rule) => JSON.stringify([rule.action, rule.resource]);

export const mapAction = (name: string): string => Object.hasOwn(ACTION_MAP, name) ? ACTION_MAP[name] : name;

/**
 * Converts V1 `permission` (effects grouped by tool) and `tools` (boolean per tool)
 * into one ordered V2 rule list. OpenCode V2 loads `tools` defaults before
 * explicit `permission` rules, which can override them for matching resources.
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
  const defaults: Rule[] = [];
  for (const [name, enabled] of Object.entries(input.tools)) {
    const tp = join(path, `tools.${name}`);
    if (typeof enabled !== "boolean") {
      ctx.warn(tp, "tools-invalid", "Expected a boolean; entry skipped.");
    } else {
      pushRule(defaults, name, "*", enabled ? "allow" : "deny", ctx, tp);
    }
  }
  return [...unshadowedRules(defaults, rules), ...rules];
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
  isObj(v) && isStr(v.action) && isStr(v.resource) && isStr(v.effect) && EFFECTS.has(v.effect);

/** A rule may disappear only if a later rule covers every match it had. */
function unshadowedRules<T>(earlier: T[], later: unknown[]): T[] {
  // V1 actions were converted before this point. Do not interpret a native
  // action as a V1 alias: V2 can treat those names as distinct actions.
  const seen = new Map<string, boolean>();
  const record = (rule: Rule, key = selector(rule)) => {
    // A wildcard allow cannot cover explicit-only actions such as artifact_publish.
    const coversDenial = rule.effect !== "allow" || !/[*?]/.test(rule.action);
    seen.set(key, coversDenial || seen.get(key) === true);
  };
  for (const rule of later) if (isRule(rule)) record(rule);

  const kept: T[] = [];
  for (let i = earlier.length - 1; i >= 0; i--) {
    const rule = earlier[i];
    if (isRule(rule)) {
      const key = selector(rule);
      const coverage = seen.get(key);
      if (coverage === true || (coverage === false && rule.effect === "allow")) continue;
      record(rule, key);
    }
    kept.push(rule);
  }
  return kept.reverse();
}

export function mergePermissionRules(
  legacy: unknown[], native: unknown[], ctx: Ctx, path: readonly string[], origin = "merge",
): unknown[] {
  const earlier = new Map(legacy.filter(isRule).map(rule => [selector(rule), rule]));
  const last = new Map<string, number>();
  native.forEach((rule, index) => { if (isRule(rule)) last.set(selector(rule), index); });
  const resolved = native.map((rule, index) => {
    if (!isRule(rule)) return rule;
    const key = selector(rule);
    const v1 = earlier.get(key);
    if (!v1 || last.get(key) !== index) return rule;
    const effect = ctx.choose([...path, rule.action, rule.resource, "effect"], v1.effect, rule.effect, origin);
    return effect === rule.effect ? rule : { ...rule, effect };
  });
  // OpenCode uses the last matching rule. All native rules retain that precedence.
  return [...unshadowedRules(legacy, resolved), ...resolved];
}

/** A per-path exception does not replace the fallback for other directories. */
export const decidesExternalDirectory = (rules: unknown[]): boolean =>
  rules.some((r) => isRule(r) && r.resource === "*" && (r.action === "external_directory" || r.action === "*"));

export type { Obj };

/** Top-level V1 `permission` + `tools` become one ordered `permissions` array. */
export function migrateTopLevelPermissions(cfg: Obj, ctx: Ctx) {
  const first = Object.keys(cfg).find((k) => k === "permission" || k === "tools");
  if (!first) return;

  const rules = convertPermissions({ tools: cfg.tools, permission: cfg.permission }, ctx, "");
  const other = first === "permission" ? "tools" : "permission";
  const hadOther = other in cfg;
  delete cfg[other];

  if (rules.length === 0 && !Array.isArray(cfg.permissions)) {
    delete cfg[first];
    ctx.change(first, "permissions", `Removed empty \`${first}\``);
    return;
  }
  rekey(cfg, first, "permissions", rules, (_, native) =>
    Array.isArray(native) ? mergePermissionRules(rules, native, ctx, ["permissions"]) : rules);
  ctx.change(
    first,
    "permissions",
    `${hadOther ? "`permission` and `tools` merged into" : `\`${first}\` converted to`} an ordered \`permissions\` array (${rules.length} rule${rules.length === 1 ? "" : "s"})`,
  );
}
