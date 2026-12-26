import type { Change, MigrationOptions, Notice, Obj, ValueConflict } from "./types";

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const isStr = (v: unknown): v is string => typeof v === "string";

/** Collects what a migration run did, so the UI can explain every edit. */
export class Ctx {
  readonly changes: Change[] = [];
  readonly notices: Notice[] = [];
  private readonly byPath = new Map<string, ValueConflict>();
  constructor(readonly opts: MigrationOptions, private readonly overrides?: ReadonlyMap<string, unknown>) {}

  get conflicts(): ValueConflict[] {
    return [...this.byPath.values()];
  }

  choose(path: readonly string[], v1: unknown, v2: unknown, origin = "merge"): unknown {
    // Values are already in V2 syntax; never swap an object or list for another shape.
    if (v1 === undefined || v2 === undefined || isObj(v1) !== isObj(v2) ||
        Array.isArray(v1) !== Array.isArray(v2)) return v2;
    const id = JSON.stringify(path);
    if (this.overrides?.has(id)) return this.overrides.get(id);
    if (!sameValue(v1, v2) && !this.overrides) this.byPath.set(id, { id, path, v1, v2, selected: "v2", origin });
    return v2;
  }

  merge(
    path: readonly string[], v1: unknown, v2: unknown, origin = "merge",
    field = (a: unknown, b: unknown, key: string) => this.merge([...path, key], a, b, origin),
  ): unknown {
    if (!isObj(v1) || !isObj(v2)) return this.choose(path, v1, v2, origin);
    return mergeNamed(v1, v2, field);
  }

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

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

export const join = (parent: string, key: string) => (parent ? `${parent}.${key}` : key);

/** Adds missing object fields; a native scalar, array or null is an explicit value. */
export function fillMissing(legacy: unknown, native: unknown): unknown {
  return mergeNamed(legacy, native, fillMissing);
}

/** Merges maps by key, preserving native key order and appending legacy-only keys. */
export function mergeNamed(
  legacy: unknown,
  native: unknown,
  merge: (legacy: unknown, native: unknown, key: string) => unknown,
): unknown {
  if (!isObj(legacy) || !isObj(native)) return native;
  return Object.fromEntries([
    ...Object.entries(native).map(([key, value]) => [key, Object.hasOwn(legacy, key) ? merge(legacy[key], value, key) : value]),
    ...Object.entries(legacy).filter(([key]) => !Object.hasOwn(native, key)),
  ]);
}

export function mergeAliasedMap(
  ctx: Ctx, path: string,
  merge = (v1: unknown, v2: unknown, target: readonly string[]) => ctx.merge(target, v1, v2),
) {
  return (legacy: unknown, native: unknown) => mergeNamed(legacy, native, (v1, v2, name) => {
    ctx.warn(join(path, name), "v1-v2-conflict", "Defined in both V1 and V2; missing fields are filled from V1.");
    return merge(v1, v2, [path, name]);
  });
}

/** Merges a canonical list by identity without reordering or removing native entries. */
export function fillList(
  legacy: unknown[],
  native: unknown[],
  identity: (entry: unknown) => string | undefined,
  merge: (legacy: unknown, native: unknown, id?: string) => unknown,
): unknown[] {
  const missing = new Map<string | symbol, unknown>();
  for (const entry of legacy) {
    const key = identity(entry) ?? Symbol();
    missing.set(key, missing.has(key) ? merge(missing.get(key), entry) : entry);
  }
  const entries = [...native];
  for (let i = native.length - 1; i >= 0; i--) {
    const entry = native[i];
    const id = identity(entry);
    if (id === undefined || !missing.has(id)) continue;
    entries[i] = merge(missing.get(id), entry, id);
    missing.delete(id);
  }
  return [...entries, ...missing.values()];
}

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
  if (newKey !== oldKey && Object.hasOwn(obj, newKey)) {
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
  return Object.fromEntries(Object.entries(obj).flatMap(([key, value]) => fn(key, value) ?? [[key, value]]));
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
