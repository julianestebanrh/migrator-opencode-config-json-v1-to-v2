import type { Obj } from "../types";
import { Ctx, canonicalModelRef, canonicalProviderId, fillList, fillMissing, isObj, isStr, rekey } from "../util";

/** Plain renames whose values keep their shape. */
export function migrateRenames(cfg: Obj, ctx: Ctx) {
  const renames: Array<[string, string]> = [
    ["snapshot", "snapshots"],
    ["attachment", "media"],
    ["reference", "references"],
  ];
  for (const [from, to] of renames) {
    if (!(from in cfg)) continue;
    rekey(cfg, from, to, cfg[from], (v1, v2) => ctx.merge([to], v1, v2));
    ctx.change(from, to, `Renamed \`${from}\` → \`${to}\``);
  }
}

/** `skills.paths` and `skills.urls` merge into one ordered array. */
export function migrateSkills(cfg: Obj, ctx: Ctx) {
  const skills = cfg.skills;
  if (!isObj(skills)) return;
  const list = [...asList(skills.paths), ...asList(skills.urls)];
  cfg.skills = list;
  ctx.change("skills", "skills", "Combined `skills.paths` and `skills.urls` into one array");
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const LOCAL_PLUGIN = /^(\.{1,2}\/|\/|~\/|file:)/;
const SCRIPT_EXT = /\.(?:[cm]?[jt]sx?)$/;

/** `plugin` becomes `plugins`; `[name, options]` tuples become `{ package, options }`. */
export function migratePlugins(cfg: Obj, ctx: Ctx) {
  if (!("plugin" in cfg)) return;
  if (!Array.isArray(cfg.plugin)) {
    ctx.warn("plugin", "invalid", "Expected an array; it was left unchanged.");
    return;
  }
  const converted = cfg.plugin.map((entry: unknown, i: number) => {
    if (!Array.isArray(entry) || !isStr(entry[0])) return entry;
    let pkg = entry[0];
    if (LOCAL_PLUGIN.test(pkg) && SCRIPT_EXT.test(pkg)) {
      pkg = pkg.replace(SCRIPT_EXT, "");
      ctx.warn(
        `plugin[${i}]`,
        "plugin-local-directory",
        `Local plugins are directories in V2. Move the ported plugin to \`${pkg}/index.ts\`.`,
      );
    }
    return entry.length > 1 ? { package: pkg, options: entry[1] } : pkg;
  });

  rekey(cfg, "plugin", "plugins", converted, (conv, existing) => {
    if (!Array.isArray(existing)) return conv;
    const pkg = (entry: unknown) => isStr(entry) ? entry : isObj(entry) && isStr(entry.package) ? entry.package : undefined;
    return fillList(converted, existing, pkg, (legacy, native, id) => {
      // A package string is just the shorthand with no option keys of its own.
      if (isStr(native) && isObj(legacy)) return legacy;
      return id === undefined ? fillMissing(legacy, native) : ctx.merge(["plugins", id], legacy, native);
    });
  });
  ctx.change("plugin", "plugins", "Renamed `plugin` → `plugins`");
  if (converted.length) {
    ctx.warn(
      "plugin",
      "plugins-must-be-ported",
      "V1 plugin implementations do not run in V2. Renaming the entry is not enough: port each plugin with the official plugin migration guide.",
    );
  }
}

/** `compaction.preserve_recent_tokens` and `reserved` move to `keep.tokens` and `buffer`. */
export function migrateCompaction(cfg: Obj, ctx: Ctx) {
  const c = cfg.compaction;
  if (!isObj(c)) return;
  const legacy = ["preserve_recent_tokens", "reserved", "tail_turns", "prune"];
  if (!legacy.some((k) => k in c)) return;

  const out: Obj = {};
  for (const [k, v] of Object.entries(c)) {
    switch (k) {
      case "preserve_recent_tokens":
        if (!("keep" in c)) out.keep = { tokens: v };
        ctx.change("compaction.preserve_recent_tokens", "compaction", "Moved to `compaction.keep.tokens`");
        break;
      case "keep":
        out.keep = "preserve_recent_tokens" in c ? ctx.merge(["compaction", "keep"], { tokens: c.preserve_recent_tokens }, v) : v;
        break;
      case "reserved":
        if (!("buffer" in c)) out.buffer = v;
        ctx.change("compaction.reserved", "compaction", "Renamed to `compaction.buffer`");
        break;
      case "buffer":
        out.buffer = ctx.choose(["compaction", "buffer"], c.reserved, v);
        break;
      case "tail_turns":
      case "prune":
        ctx.warn(`compaction.${k}`, "compaction-field-removed", `\`compaction.${k}\` has no V2 equivalent and was removed. V2 retains recent context by token budget (\`compaction.keep.tokens\`).`);
        break;
      default:
        out[k] = v;
    }
  }
  cfg.compaction = out;
}

/** Top-level fields that were renamed, relocated or dropped. */
export function migrateTopLevel(cfg: Obj, ctx: Ctx) {
  if ("autoshare" in cfg) {
    const auto = cfg.autoshare === true;
    if ("share" in cfg && typeof cfg.autoshare === "boolean") {
      rekey(cfg, "autoshare", "share", auto ? "auto" : "manual", (v1, v2) => ctx.choose(["share"], v1, v2));
    } else if (!("share" in cfg) && auto) rekey(cfg, "autoshare", "share", "auto");
    else delete cfg.autoshare;
    ctx.change("autoshare", "share", auto ? "`autoshare: true` → `share: \"auto\"`" : "Removed `autoshare` (the default is manual sharing)");
  }

  if ("autoupdate" in cfg) {
    const v = cfg.autoupdate;
    const mapped = v === false ? "disable" : v === true ? "auto" : v === "notify" ? "notify" : undefined;
    if (mapped === undefined) {
      ctx.warn("autoupdate", "invalid", "Unrecognized value; it was left unchanged.");
    } else {
      rekey(cfg, "autoupdate", "update", mapped, (v1, v2) => ctx.choose(["update"], v1, v2));
      ctx.change("autoupdate", "update", `\`autoupdate: ${JSON.stringify(v)}\` → \`update: "${mapped}"\``);
    }
  }

  if ("logLevel" in cfg) {
    ctx.warn("logLevel", "removed-field", `\`logLevel\` is ignored by V2. Start OpenCode with OPENCODE_LOG_LEVEL=${String(cfg.logLevel)} instead.`);
    delete cfg.logLevel;
  }
  if ("server" in cfg) {
    ctx.warn("server", "removed-field", "`server` is ignored by V2 (the server API is a breaking change). Use the V2 service and explicit server options; the previous values were removed.");
    delete cfg.server;
  }

  if ("subagent_depth" in cfg) {
    const exp: Obj = isObj(cfg.experimental) ? cfg.experimental : {};
    exp.subagent_depth = "subagent_depth" in exp
      ? ctx.choose(["experimental", "subagent_depth"], cfg.subagent_depth, exp.subagent_depth)
      : cfg.subagent_depth;
    cfg.experimental = exp;
    delete cfg.subagent_depth;
    ctx.change("subagent_depth", "experimental", "Moved to `experimental.subagent_depth`");
  }

  if ("small_model" in cfg) {
    if (isStr(cfg.small_model)) {
      const agents: Obj = isObj(cfg.agents) ? cfg.agents : {};
      const title: Obj = isObj(agents.title) ? agents.title : {};
      const legacy = canonicalModelRef(cfg.small_model);
      title.model = "model" in title ? ctx.choose(["agents", "title", "model"], legacy, title.model, "small_model") : legacy;
      agents.title = title;
      rekey(cfg, "small_model", "agents", agents, (conv, existing) => ({ ...(existing as Obj), ...(conv as Obj) }));
      ctx.change("small_model", "agents", "Moved to `agents.title.model`");
    } else {
      ctx.warn("small_model", "invalid", "Expected a model reference string; it was left unchanged.");
    }
  }

  // Model references keep working in V1 syntax; only legacy built-in provider IDs change.
  if (isStr(cfg.model)) {
    const next = canonicalModelRef(cfg.model);
    if (next !== cfg.model) {
      cfg.model = next;
      ctx.change("model", "providers", `Provider ID updated: \`${next}\``);
    }
  }
  for (const key of ["enabled_providers", "disabled_providers"]) {
    const list = cfg[key];
    if (!Array.isArray(list)) continue;
    const next = list.map((id) => (isStr(id) ? canonicalProviderId(id) : id));
    if (next.some((id, i) => id !== list[i])) {
      cfg[key] = next;
      ctx.change(key, "providers", "Legacy provider IDs replaced with their canonical V2 IDs");
    }
  }
}

const REMOVED_EXPERIMENTAL = ["batch_tool", "openTelemetry", "primary_tools", "continue_loop_on_deny"];

/** Drops experimental flags V2 ignores, and removes `experimental` when it ends up empty. */
export function cleanExperimental(cfg: Obj, ctx: Ctx) {
  const exp = cfg.experimental;
  if (!isObj(exp)) return;
  for (const key of REMOVED_EXPERIMENTAL) {
    if (key in exp) {
      ctx.warn(`experimental.${key}`, "removed-field", `\`experimental.${key}\` is ignored by V2 and was removed.`);
      delete exp[key];
    }
  }
  if (Object.keys(exp).length === 0) delete cfg.experimental;
}

/** Notes about settings that were not touched but behave differently in V2. */
export function addInformationalNotices(cfg: Obj, ctx: Ctx) {
  const terminalKeys = ["theme", "keybinds", "tui", "layout"].filter((k) => k in cfg);
  if (terminalKeys.length) {
    ctx.info(
      terminalKeys.join(", "),
      "terminal-settings",
      "Terminal client settings now live in the global `~/.config/opencode/cli.json`. V2 imports your global `tui.json` automatically on first run; these keys were left untouched here.",
    );
  }
  if (cfg.lsp !== undefined && cfg.lsp !== false) {
    ctx.info("lsp", "lsp-not-run", "V2 preserves `lsp` but does not run language servers, expose LSP tools or produce diagnostics.");
  }
  if (Array.isArray(cfg.enabled_providers) || Array.isArray(cfg.disabled_providers)) {
    ctx.info("enabled_providers", "provider-filters", "Provider filters keep working in V1 syntax; V2 normalizes them into policies automatically.");
  }
}
