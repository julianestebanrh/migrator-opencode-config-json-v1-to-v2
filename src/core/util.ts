import type { Change, MigrationOptions, Notice, Obj } from "./types";

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const isStr = (v: unknown): v is string => typeof v === "string";

/** Collects what a migration run did, so the UI can explain every edit. */
export class Ctx {
  readonly changes: Change[] = [];
  readonly notices: Notice[] = [];
  constructor(readonly opts: MigrationOptions) {}

  change(path: string, rule: string, message: string) {
    this.changes.push({ path, rule, message });
  }
  warn(path: string, code: string, message: string) {
    this.notices.push({ path, severity: "warn", code, message });
  }
  info(path: string, code: string, message: string) {
    this.notices.push({ path, severity: "info", code, message });
  }
}

export const join = (parent: string, key: string) => (parent ? `${parent}.${key}` : key);

/**
 * Replaces `oldKey` with `newKey` in place, keeping the position of the entry so
 * the output stays diff-friendly. If `newKey` already exists (a native V2 value
 * coexisting with the V1 one), the V2 value wins, as the official guide states,
 * unless `merge` reconciles both.
 */
export function rekey(
  obj: Obj,
  oldKey: string,
  newKey: string,
  value: unknown,
  merge?: (converted: unknown, existing: unknown) => unknown,
) {
  if (newKey !== oldKey && newKey in obj) {
    const existing = obj[newKey];
    delete obj[oldKey];
    obj[newKey] = merge ? merge(value, existing) : existing;
    return;
  }
  const entries = Object.entries(obj);
  for (const k of Object.keys(obj)) delete obj[k];
  for (const [k, v] of entries) obj[k === oldKey ? newKey : k] = k === oldKey ? value : v;
}

/** Rebuilds an object mapping each entry through `fn`, preserving key order. */
export function mapEntries(
  obj: Obj,
  fn: (key: string, value: unknown) => Array<[string, unknown]> | null,
): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(obj)) {
    const res = fn(k, v);
    if (res === null) out[k] = v;
    else for (const [nk, nv] of res) out[nk] = nv;
  }
  return out;
}

/** Joins a separate `variant` into a `provider/model` reference as `provider/model#variant`. */
export function joinVariant(model: unknown, variant: unknown): unknown {
  if (!isStr(model) || !isStr(variant) || variant === "") return model;
  return model.includes("#") ? model : `${model}#${variant}`;
}

const PROVIDER_ALIASES: Record<string, string> = {
  "azure-cognitive-services": "azure",
  "google-vertex-anthropic": "google-vertex",
};

export const canonicalProviderId = (id: string): string => PROVIDER_ALIASES[id] ?? id;

/** Rewrites the provider segment of a `provider/model[#variant]` reference. */
export function canonicalModelRef(ref: string): string {
  const slash = ref.indexOf("/");
  if (slash <= 0) return ref;
  const canonical = canonicalProviderId(ref.slice(0, slash));
  return canonical === ref.slice(0, slash) ? ref : canonical + ref.slice(slash);
}

export function deepClone<T>(v: T): T {
  return structuredClone(v);
}
