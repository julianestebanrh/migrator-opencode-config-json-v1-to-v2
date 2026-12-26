import type { Obj } from "../types";
import { Ctx, canonicalModelRef, isObj, isStr, joinVariant, mapEntries, mergeAliasedMap, rekey } from "../util";

function convertCommand(cmd: unknown, ctx: Ctx, path: string, legacyMap: boolean): unknown {
  if (!isObj(cmd)) return cmd;
  const out: Obj = {};
  const notes: string[] = [];

  for (const [key, value] of Object.entries(cmd)) {
    switch (key) {
      case "subtask":
        if (!("subagent" in cmd)) out.subagent = value;
        notes.push("subtask → subagent");
        break;
      case "subagent":
        out.subagent = ctx.choose(["commands", path.slice(path.indexOf(".") + 1), key], cmd.subtask, value, path);
        break;
      case "model": {
        const model = legacyMap && isStr(value) ? canonicalModelRef(value) : value;
        const joined = joinVariant(model, cmd.variant);
        out.model = joined;
        if (joined !== value) notes.push("model + variant → model#variant");
        break;
      }
      case "variant":
        if (!("model" in cmd)) {
          ctx.warn(`${path}.variant`, "variant-without-model", "`variant` has no `model` to join and was removed.");
        }
        break;
      default:
        out[key] = value;
    }
  }
  if (notes.length) ctx.change(path, "commands", [...new Set(notes)].join(", "));
  return out;
}

/** `command` becomes `commands`; `subtask` becomes `subagent`. */
export function migrateCommands(cfg: Obj, ctx: Ctx) {
  if (isObj(cfg.commands)) {
    cfg.commands = mapEntries(cfg.commands, (name, c) => [[name, convertCommand(c, ctx, `commands.${name}`, false)]]);
  }
  if (!("command" in cfg)) return;
  if (!isObj(cfg.command)) {
    ctx.warn("command", "invalid", "Expected a map of commands; it was removed.");
    delete cfg.command;
    return;
  }
  const converted = mapEntries(cfg.command, (name, c) => [[name, convertCommand(c, ctx, `command.${name}`, true)]]);
  rekey(cfg, "command", "commands", converted, mergeAliasedMap(ctx, "commands"));
  ctx.change("command", "commands", "Renamed `command` → `commands`");
}
