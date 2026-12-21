import type { Obj } from "../types";
import { Ctx, canonicalProviderId, isObj, isStr, mapEntries, rekey } from "../util";
import { v2Wins } from "./agents";

/** Keys that only exist in the native V2 provider shape. */
const V2_PROVIDER_KEYS = ["package", "settings", "compatibility", "canonical", "headers", "body", "discovery"];
/** Keys that only exist in the native V2 model shape. */
const V2_MODEL_KEYS = ["modelID", "capabilities", "settings", "compatibility", "disabled", "body", "type", "package", "realtime", "releaseDate"];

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

function convertCost(cost: unknown): unknown {
  if (!isObj(cost) || !("cache_read" in cost || "cache_write" in cost)) return cost;
  const out: Obj = {};
  let cacheDone = false;
  for (const [k, v] of Object.entries(cost)) {
    if (k === "cache_read" || k === "cache_write") {
      if (!cacheDone) {
        const cache: Obj = {};
        if ("cache_read" in cost) cache.read = cost.cache_read;
        if ("cache_write" in cost) cache.write = cost.cache_write;
        out.cache = cache;
        cacheDone = true;
      }
    } else out[k] = v;
  }
  return out;
}

function convertModel(model: unknown, ctx: Ctx, path: string): unknown {
  if (!isObj(model)) return model;
  if (V2_MODEL_KEYS.some((k) => k in model) || Array.isArray(model.variants)) return model;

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
        out.modelID = value;
        notes.push("id → modelID");
        break;
      case "release_date":
        out.releaseDate = value;
        notes.push("release_date → releaseDate");
        break;
      case "tool_call":
      case "modalities":
        if (!capabilitiesDone) {
          const caps = capabilities();
          if (Object.keys(caps).length) out.capabilities = caps;
          capabilitiesDone = true;
          notes.push("tool_call/modalities → capabilities");
        }
        break;
      case "status":
        if (value === "deprecated") {
          out.disabled = true;
          notes.push("status: deprecated → disabled");
        } else {
          ctx.warn(`${path}.status`, "model-field-ignored", `\`status: ${JSON.stringify(value)}\` is ignored by V2 and was removed.`);
        }
        break;
      case "cost":
        out.cost = convertCost(value);
        if (out.cost !== value) notes.push("cost.cache_* → cost.cache");
        break;
      case "options":
        out.settings = value;
        notes.push("options → settings");
        break;
      case "variants":
        out.variants = convertVariants(value, ctx, `${path}.variants`);
        notes.push("variants → array");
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

function convertProvider(provider: unknown, ctx: Ctx, path: string): unknown {
  if (!isObj(provider)) return provider;
  if (V2_PROVIDER_KEYS.some((k) => k in provider)) return provider;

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
        out.package = convertPackage(value, ctx, `${path}.npm`);
        notes.push("npm → package");
        break;
      case "api":
      case "options":
        if (!requestDone) {
          if (Object.keys(settings).length) out.settings = settings;
          if (headers) out.headers = headers;
          if (compatibility) out.compatibility = compatibility;
          requestDone = true;
          notes.push(key === "api" ? "api → settings.baseURL" : "options → settings/headers/compatibility");
        }
        break;
      case "models":
        out.models = isObj(value)
          ? mapEntries(value, (id, m) => [[id, convertModel(m, ctx, `${path}.models.${id}`)]])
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

/** `provider` becomes `providers`; request settings are split into `settings`, `headers` and `compatibility`. */
export function migrateProviders(cfg: Obj, ctx: Ctx) {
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
    converted[target] = convertProvider(p, ctx, `provider.${id}`);
  }
  rekey(cfg, "provider", "providers", converted, v2Wins(ctx, "providers"));
  ctx.change("provider", "providers", "Renamed `provider` → `providers`");
}
