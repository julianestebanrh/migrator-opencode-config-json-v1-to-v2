import type { Obj } from "../types";
import { Ctx, canonicalModelRef, isObj, isStr, joinVariant, mapEntries, mergeAliasedMap, rekey } from "../util";
import { convertPermissions, mergePermissionRules, type Rule } from "./permissions";

function convertAgent(agent: unknown, ctx: Ctx, path: string, legacyMap: boolean, primaryByDefault = false): unknown {
  if (!isObj(agent)) return agent;
  const target = ["agents", path.slice(path.indexOf(".") + 1)];

  const out: Obj = {};
  const notes: string[] = [];
  const hasLegacyPermissions = "permission" in agent || "tools" in agent;
  let legacyRules: Rule[] | undefined;
  const getLegacyRules = () => legacyRules ??= convertPermissions(agent, ctx, path);

  for (const [key, value] of Object.entries(agent)) {
    switch (key) {
      case "prompt":
        if (!("system" in agent)) out.system = value;
        notes.push("prompt → system");
        break;
      case "disable":
        if (!("disabled" in agent)) out.disabled = value;
        notes.push("disable → disabled");
        break;
      case "maxSteps":
        if (!("steps" in agent)) out.steps = value;
        notes.push("maxSteps → steps");
        break;
      case "system":
      case "disabled":
      case "steps": {
        const alias = { system: "prompt", disabled: "disable", steps: "maxSteps" }[key];
        out[key] = ctx.choose([...target, key], agent[alias], value, path);
        break;
      }
      case "model": {
        const model = legacyMap && isStr(value) ? canonicalModelRef(value) : value;
        const joined = joinVariant(model, agent.variant);
        out.model = joined;
        if (joined !== value) notes.push("model + variant → model#variant");
        break;
      }
      case "variant":
        if (!("model" in agent)) {
          ctx.warn(`${path}.variant`, "variant-without-model", "`variant` has no `model` to join and was removed.");
        }
        break;
      case "tools":
      case "permission":
        if (!("permissions" in agent)) out.permissions = getLegacyRules();
        notes.push("permission/tools → permissions");
        break;
      case "permissions":
        if (hasLegacyPermissions) {
          out.permissions = Array.isArray(value)
            ? mergePermissionRules(getLegacyRules(), value, ctx, [...target, "permissions"], path)
            : getLegacyRules();
        } else {
          out.permissions = value;
        }
        break;
      case "temperature":
      case "top_p":
      case "options":
        ctx.warn(
          `${path}.${key}`,
          "agent-sampling-removed",
          `Agent \`${key}\` (${JSON.stringify(value)}) has no effect in V2 and was removed. Set it on a model variant instead.`,
        );
        break;
      case "name":
        ctx.warn(`${path}.name`, "agent-name-ignored", "Agent `name` inside JSON config is ignored by V2 and was removed.");
        break;
      default:
        out[key] = value;
    }
  }

  if (primaryByDefault && !("mode" in out)) {
    out.mode = "primary";
    notes.push("mode map → primary agent");
  }
  if (notes.length) ctx.change(path, "agents", [...new Set(notes)].join(", "));
  return out;
}

/** `agent` and the deprecated `mode` map become `agents`. */
export function migrateAgents(cfg: Obj, ctx: Ctx) {
  if (isObj(cfg.agents)) {
    cfg.agents = mapEntries(cfg.agents, (name, a) => [[name, convertAgent(a, ctx, `agents.${name}`, false)]]);
  }
  const hasAgent = "agent" in cfg;
  const hasMode = "mode" in cfg;
  if (!hasAgent && !hasMode) return;

  let converted: Obj = {};

  if (hasMode) {
    if (isObj(cfg.mode)) {
      converted = mapEntries(cfg.mode, (name, a) => [[name, convertAgent(a, ctx, `mode.${name}`, true, true)]]);
    } else {
      ctx.warn("mode", "invalid", "Expected a map of agents; it was removed.");
    }
  }
  if (hasAgent) {
    if (isObj(cfg.agent)) {
      for (const [name, a] of Object.entries(cfg.agent)) {
        const next = convertAgent(a, ctx, `agent.${name}`, true);
        const prev = converted[name];
        converted[name] = isObj(prev) && isObj(next) ? { ...prev, ...next } : next;
      }
    } else {
      ctx.warn("agent", "invalid", "Expected a map of agents; it was removed.");
    }
  }

  const source = hasAgent ? "agent" : "mode";
  if (hasAgent && hasMode) delete cfg.mode;
  rekey(cfg, source, "agents", converted, mergeAliasedMap(ctx, "agents", (v1, v2, path) =>
    ctx.merge(path, v1, v2, "merge", (a, b, key) =>
      key === "permissions" && Array.isArray(a) && Array.isArray(b)
        ? mergePermissionRules(a, b, ctx, [...path, key])
        : ctx.merge([...path, key], a, b))));
  ctx.change(source, "agents", `Renamed \`${source}\` → \`agents\`${hasAgent && hasMode ? " (merged with the deprecated `mode` map)" : ""}`);
}
