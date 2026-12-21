import type { Obj } from "../types";
import { Ctx, canonicalModelRef, isObj, isStr, joinVariant, mapEntries, rekey } from "../util";
import { v2Wins } from "./agents";

function convertCommand(cmd: unknown, ctx: Ctx, path: string): unknown {
  if (!isObj(cmd)) return cmd;
  const out: Obj = {};
  const notes: string[] = [];

  for (const [key, value] of Object.entries(cmd)) {
    switch (key) {
      case "subtask":
        out.subagent = value;
        notes.push("subtask → subagent");
        break;
      case "model": {
        const model = isStr(value) ? canonicalModelRef(value) : value;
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
  if (!("command" in cfg)) return;
  if (!isObj(cfg.command)) {
    ctx.warn("command", "invalid", "Expected a map of commands; it was removed.");
    delete cfg.command;
    return;
  }
  const converted = mapEntries(cfg.command, (name, c) => [[name, convertCommand(c, ctx, `command.${name}`)]]);
  rekey(cfg, "command", "commands", converted, v2Wins(ctx, "commands"));
  ctx.change("command", "commands", "Renamed `command` → `commands`");
}
