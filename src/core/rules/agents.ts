import type { Obj } from "../types";
import { Ctx, canonicalModelRef, isObj, isStr, joinVariant, mapEntries, rekey } from "../util";
import { convertPermissions } from "./permissions";

/** Keys that only exist in the native V2 agent shape. */
const V2_AGENT_KEYS = ["permissions", "request", "system", "disabled"];

/**
 * Converts one V1 agent. An entry that already uses native V2 keys is left alone,
 * because the official guide asks to keep each nested entry in a single format.
 */
export function convertAgent(agent: unknown, ctx: Ctx, path: string, primaryByDefault = false): unknown {
  if (!isObj(agent)) return agent;
  if (V2_AGENT_KEYS.some((k) => k in agent)) return agent;

  const out: Obj = {};
  const notes: string[] = [];
  let permissionsDone = false;

  for (const [key, value] of Object.entries(agent)) {
    switch (key) {
      case "prompt":
        if (!("system" in agent)) out.system = value;
        notes.push("prompt → system");
        break;
      case "disable":
        out.disabled = value;
        notes.push("disable → disabled");
        break;
      case "maxSteps":
        if (!("steps" in agent)) out.steps = value;
        notes.push("maxSteps → steps");
        break;
      case "model": {
        const model = isStr(value) ? canonicalModelRef(value) : value;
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
        if (!permissionsDone) {
          out.permissions = convertPermissions(agent, ctx, path);
          notes.push("permission/tools → permissions");
          permissionsDone = true;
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

const v2Wins = (ctx: Ctx, path: string) => (converted: unknown, existing: unknown) => {
  if (!isObj(converted) || !isObj(existing)) return existing;
  for (const name of Object.keys(converted)) {
    if (name in existing) {
      ctx.warn(`${path}.${name}`, "v1-v2-conflict", `Defined in both V1 and V2 form; the native V2 entry was kept.`);
    }
  }
  return { ...converted, ...existing };
};

/** `agent` and the deprecated `mode` map become `agents`. */
export function migrateAgents(cfg: Obj, ctx: Ctx) {
  const hasAgent = "agent" in cfg;
  const hasMode = "mode" in cfg;
  if (!hasAgent && !hasMode) return;

  let converted: Obj = {};

  if (hasMode) {
    if (isObj(cfg.mode)) {
      converted = mapEntries(cfg.mode, (name, a) => [[name, convertAgent(a, ctx, `mode.${name}`, true)]]);
    } else {
      ctx.warn("mode", "invalid", "Expected a map of agents; it was removed.");
    }
  }
  if (hasAgent) {
    if (isObj(cfg.agent)) {
      for (const [name, a] of Object.entries(cfg.agent)) {
        const next = convertAgent(a, ctx, `agent.${name}`);
        const prev = converted[name];
        converted[name] = isObj(prev) && isObj(next) ? { ...prev, ...next } : next;
      }
    } else {
      ctx.warn("agent", "invalid", "Expected a map of agents; it was removed.");
    }
  }

  const source = hasAgent ? "agent" : "mode";
  if (hasAgent && hasMode) delete cfg.mode;
  rekey(cfg, source, "agents", converted, v2Wins(ctx, "agents"));
  ctx.change(source, "agents", `Renamed \`${source}\` → \`agents\`${hasAgent && hasMode ? " (merged with the deprecated `mode` map)" : ""}`);
}

export { v2Wins };
