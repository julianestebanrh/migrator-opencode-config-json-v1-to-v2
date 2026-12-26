import type { Obj } from "../types";
import { Ctx, canonicalProviderId, fillList, fillMissing, isObj, isStr, mapEntries, mergeAliasedMap, rekey } from "../util";

/** AI SDK packages get the `aisdk:` prefix in V2. */
const AI_SDK_PACKAGE = /^@ai-sdk\/|ai-sdk-provider/;

function convertPackage(pkg: unknown, ctx: Ctx, path: string): unknown {
  if (!isStr(pkg) || pkg.startsWith("aisdk:")) return pkg;
  if (AI_SDK_PACKAGE.test(pkg)) return `aisdk:${pkg}`;
  ctx.warn(
    path,
    "provider-package-unknown",
    `\`${pkg}\` is not a recognizable AI SDK package, so it was copied without the \`aisdk:\` prefix. Verify the runtime package for V2.`,
  );
  return pkg;
}

function convertVariants(variants: unknown, ctx: Ctx, path: string): unknown {
  if (!isObj(variants)) return variants;
  const out: Obj[] = [];
  for (const [id, raw] of Object.entries(variants)) {
    if (!isObj(raw)) {
      ctx.warn(`${path}.${id}`, "variant-invalid", "Expected an options object; the variant was removed.");
      continue;
    }
    if (raw.disabled === true) {
      ctx.warn(
        `${path}.${id}`,
        "variant-disabled",
        "A disabled variant has no V2 equivalent; the entry was removed. Check that the variant is not still offered by the model catalog.",
      );
      continue;
    }
    const { disabled: _drop, ...settings } = raw;
    void _drop;
    out.push({ id, ...(Object.keys(settings).length ? { settings } : {}) });
  }
  return out;
}

function convertCost(cost: unknown, ctx: Ctx, target: readonly string[], origin: string): unknown {
  if (!isObj(cost) || !("cache_read" in cost || "cache_write" in cost)) return cost;
  const legacy: Obj = {};
  if ("cache_read" in cost) legacy.read = cost.cache_read;
  if ("cache_write" in cost) legacy.write = cost.cache_write;
  const firstAlias = Object.keys(cost).find((k) => k === "cache_read" || k === "cache_write");
  return mapEntries(cost, (key, value) => {
    if (key === "cache") return [[key, ctx.merge([...target, key], legacy, value, origin)]];
    if (key === "cache_read" || key === "cache_write") {
      return key === firstAlias && !("cache" in cost) ? [["cache", legacy]] : [];
    }
    return null;
  });
}

function convertModel(model: unknown, ctx: Ctx, path: string, target: readonly string[]): unknown {
  if (!isObj(model)) return model;
  const out: Obj = {};
  const notes: string[] = [];
  let capabilitiesDone = false;

  const capabilities = (): Obj => {
    const caps: Obj = {};
    if ("tool_call" in model) caps.tools = model.tool_call;
    if (isObj(model.modalities)) {
      if ("input" in model.modalities) caps.input = model.modalities.input;
      if ("output" in model.modalities) caps.output = model.modalities.output;
    }
    return caps;
  };

  for (const [key, value] of Object.entries(model)) {
    switch (key) {
      case "id":
        if (!("modelID" in model)) out.modelID = value;
        notes.push("id → modelID");
        break;
      case "release_date":
        if (!("releaseDate" in model)) out.releaseDate = value;
        notes.push("release_date → releaseDate");
        break;
      case "modelID":
      case "releaseDate":
      case "disabled": {
        const legacy = key === "modelID" ? model.id : key === "releaseDate" ? model.release_date
          : model.status === "deprecated" ? true : undefined;
        out[key] = ctx.choose([...target, key], legacy, value, path);
        break;
      }
      case "tool_call":
      case "modalities":
        if (!capabilitiesDone) {
          const caps = capabilities();
          if (Object.keys(caps).length && !("capabilities" in model)) out.capabilities = caps;
          capabilitiesDone = true;
          notes.push("tool_call/modalities → capabilities");
        }
        break;
      case "capabilities":
        out.capabilities = ctx.merge([...target, key], capabilities(), value, path);
        break;
      case "status":
        if (value === "deprecated") {
          if (!("disabled" in model)) out.disabled = true;
          notes.push("status: deprecated → disabled");
        } else {
          ctx.warn(`${path}.status`, "model-field-ignored", `\`status: ${JSON.stringify(value)}\` is ignored by V2 and was removed.`);
        }
        break;
      case "cost":
        out.cost = convertCost(value, ctx, [...target, key], path);
        if (out.cost !== value) notes.push("cost.cache_* → cost.cache");
        break;
      case "options":
        if (!("settings" in model)) out.settings = value;
        notes.push("options → settings");
        break;
      case "settings":
        out.settings = ctx.merge([...target, key], model.options, value, path);
        break;
      case "variants":
        out.variants = convertVariants(value, ctx, `${path}.variants`);
        if (isObj(value)) notes.push("variants → array");
        break;
      case "attachment":
      case "reasoning":
      case "temperature":
      case "experimental":
        ctx.warn(`${path}.${key}`, "model-field-ignored", `Model \`${key}\` is ignored by V2 and was removed.`);
        break;
      case "interleaved":
        if (typeof value === "boolean") {
          ctx.warn(`${path}.interleaved`, "model-field-ignored", "A boolean `interleaved` is ignored by V2 and was removed.");
        } else out[key] = value;
        break;
      case "provider":
        ctx.warn(
          `${path}.provider`,
          "model-provider-override",
          "A per-model `provider` override (npm/api) has no documented V2 mapping and was copied unchanged. Review it manually.",
        );
        out[key] = value;
        break;
      default:
        out[key] = value;
    }
  }
  if (notes.length) ctx.change(path, "providers", [...new Set(notes)].join(", "));
  return out;
}

function convertProvider(provider: unknown, ctx: Ctx, path: string, target: readonly string[]): unknown {
  if (!isObj(provider)) return provider;

  const settings: Obj = {};
  let headers: Obj | undefined;
  let compatibility: Obj | undefined;

  if (isStr(provider.api)) settings.baseURL = provider.api;
  if (isObj(provider.options)) {
    for (const [k, v] of Object.entries(provider.options)) {
      if (k === "headers" && isObj(v)) headers = v;
      else if (k === "setCacheKey") compatibility = { supportsPromptCacheKey: v };
      else settings[k] = v;
    }
  }

  const out: Obj = {};
  const notes: string[] = [];
  let requestDone = false;

  for (const [key, value] of Object.entries(provider)) {
    switch (key) {
      case "npm":
        if (!("package" in provider)) out.package = convertPackage(value, ctx, `${path}.npm`);
        notes.push("npm → package");
        break;
      case "package":
        out.package = ctx.choose([...target, key], "npm" in provider ? convertPackage(provider.npm, ctx, `${path}.npm`) : undefined, value, path);
        break;
      case "api":
      case "options":
        if (!requestDone) {
          if (Object.keys(settings).length && !("settings" in provider)) out.settings = settings;
          if (headers && !("headers" in provider)) out.headers = headers;
          if (compatibility && !("compatibility" in provider)) out.compatibility = compatibility;
          requestDone = true;
          notes.push(key === "api" ? "api → settings.baseURL" : "options → settings/headers/compatibility");
        }
        break;
      case "settings":
        out.settings = ctx.merge([...target, key], settings, value, path);
        break;
      case "headers":
        out.headers = ctx.merge([...target, key], headers, value, path);
        break;
      case "compatibility":
        out.compatibility = ctx.merge([...target, key], compatibility, value, path);
        break;
      case "models":
        out.models = isObj(value)
          ? mapEntries(value, (id, m) => [[id, convertModel(m, ctx, `${path}.models.${id}`, [...target, "models", id])]])
          : value;
        break;
      case "id":
      case "whitelist":
      case "blacklist":
        ctx.warn(`${path}.${key}`, "provider-field-ignored", `Provider \`${key}\` is ignored by V2 and was removed.`);
        break;
      default:
        out[key] = value;
    }
  }
  if (notes.length) ctx.change(path, "providers", [...new Set(notes)].join(", "));
  return out;
}

function mergeModel(legacy: unknown, native: unknown, ctx: Ctx, path: readonly string[]): unknown {
  return ctx.merge(path, legacy, native, "merge", (v1, v2, key) => {
    if (key !== "variants" || !Array.isArray(v1) || !Array.isArray(v2)) return ctx.merge([...path, key], v1, v2);
    const id = (entry: unknown) => isObj(entry) && isStr(entry.id) ? entry.id : undefined;
    return fillList(v1, v2, id, (a, b, name) =>
      name === undefined ? fillMissing(a, b) : ctx.merge([...path, "variants", name], a, b));
  });
}

function mergeProvider(legacy: unknown, native: unknown, ctx: Ctx, path: readonly string[]): unknown {
  return ctx.merge(path, legacy, native, "merge", (v1, v2, key) => key === "models"
    ? ctx.merge([...path, key], v1, v2, "merge", (a, b, name) => mergeModel(a, b, ctx, [...path, key, name]))
    : ctx.merge([...path, key], v1, v2));
}

/** `provider` becomes `providers`; request settings are split into `settings`, `headers` and `compatibility`. */
export function migrateProviders(cfg: Obj, ctx: Ctx) {
  if (isObj(cfg.providers)) {
    cfg.providers = mapEntries(cfg.providers, (id, p) => [[id, convertProvider(p, ctx, `providers.${id}`, ["providers", id])]]);
  }
  if (!("provider" in cfg)) return;
  if (!isObj(cfg.provider)) {
    ctx.warn("provider", "invalid", "Expected a map of providers; it was left unchanged.");
    return;
  }

  const converted: Obj = {};
  for (const [id, p] of Object.entries(cfg.provider)) {
    const canonical = canonicalProviderId(id);
    let target = id;
    if (canonical !== id) {
      if (canonical in cfg.provider) {
        ctx.warn(`provider.${id}`, "provider-id-collision", `\`${id}\` maps to \`${canonical}\`, which is also defined; the legacy ID was kept. Merge them manually.`);
      } else {
        target = canonical;
        ctx.change(`provider.${id}`, "providers", `Provider ID \`${id}\` → \`${canonical}\``);
      }
    }
    converted[target] = convertProvider(p, ctx, `provider.${id}`, ["providers", target]);
  }
  rekey(cfg, "provider", "providers", converted, mergeAliasedMap(ctx, "providers",
    (v1, v2, path) => mergeProvider(v1, v2, ctx, path)));
  ctx.change("provider", "providers", "Renamed `provider` → `providers`");
}
