import type { Obj } from "../types";
import { Ctx, isObj, isStr, mapEntries, mergeNamed } from "../util";

const OAUTH_KEYS: Record<string, string> = {
  clientId: "client_id",
  clientSecret: "client_secret",
  callbackPort: "callback_port",
  redirectUri: "redirect_uri",
};

function convertServer(server: unknown, ctx: Ctx, name: string, legacyLocation: boolean): unknown {
  const path = legacyLocation ? `mcp.${name}` : `mcp.servers.${name}`;
  const target = ["mcp", "servers", name];
  if (!isObj(server)) {
    if (!legacyLocation) return server;
    ctx.warn(path, "mcp-invalid", "Expected a server object; the entry was removed.");
    return null;
  }
  if (!isStr(server.type)) {
    if (!legacyLocation) return server;
    ctx.warn(
      path,
      "mcp-untyped-entry",
      "An entry without `type` (for example an enabled-only override) is ignored by V2 and was removed.",
    );
    return null;
  }

  const out: Obj = {};
  for (const [key, value] of Object.entries(server)) {
    switch (key) {
      case "enabled":
        // `disabled` defaults to false, so only the non-default value is written.
        if (value === false && !("disabled" in server)) out.disabled = true;
        break;
      case "disabled":
        out.disabled = ctx.choose([...target, key], typeof server.enabled === "boolean" ? !server.enabled : undefined, value, path);
        break;
      case "timeout":
        out.timeout = typeof value === "number" ? { catalog: value, execution: value } : value;
        break;
      case "oauth":
        out.oauth = isObj(value)
          ? mapEntries(value, (k, v) => {
            if (!Object.hasOwn(OAUTH_KEYS, k)) {
              const alias = Object.keys(OAUTH_KEYS).find(old => OAUTH_KEYS[old] === k);
              return alias ? [[k, ctx.choose([...target, "oauth", k], value[alias], v, path)]] : null;
            }
            const canonical = OAUTH_KEYS[k];
            return Object.hasOwn(value, canonical) ? [] : [[canonical, v]];
          })
          : value;
        break;
      default:
        out[key] = value;
    }
  }
  if (legacyLocation) ctx.change(path, "mcp", `Moved to \`mcp.servers.${path.slice("mcp.".length)}\``);
  else ctx.change(path, "mcp", "Converted legacy MCP server fields.");
  return out;
}

/**
 * V1 keeps servers directly under `mcp`; V2 groups them under `mcp.servers`, inverts
 * `enabled` into `disabled`, and splits timeouts by purpose. Mixed V1/V2 members
 * inside `mcp` are supported, as in the official guide.
 */
export function migrateMcp(cfg: Obj, ctx: Ctx) {
  if ("mcp" in cfg && !isObj(cfg.mcp)) {
    ctx.warn("mcp", "invalid", "Expected an object; it was left unchanged.");
    return;
  }
  const experimental = isObj(cfg.experimental) ? cfg.experimental : undefined;
  const legacyTimeout = experimental?.mcp_timeout;
  const hasLegacyTimeout = typeof legacyTimeout === "number";

  if (!("mcp" in cfg) && !hasLegacyTimeout) return;
  const src = isObj(cfg.mcp) ? cfg.mcp : {};

  let timeout: Obj | undefined;
  let servers: Obj = {};
  const v1Servers: Obj = {};
  let sawV1 = false;

  for (const [key, value] of Object.entries(src)) {
    if (key === "servers" && isObj(value) && !isStr(value.type)) {
      servers = mapEntries(value, (name, server) => {
        const mixed = isObj(server) && isStr(server.type) && (
          "enabled" in server || typeof server.timeout === "number" ||
          (isObj(server.oauth) && Object.keys(server.oauth).some((k) => Object.hasOwn(OAUTH_KEYS, k)))
        );
        if (!mixed) return null;
        sawV1 = true;
        return [[name, convertServer(server, ctx, name, false)]];
      });
    } else if (key === "timeout" && isObj(value) && !isStr(value.type)) {
      timeout = { ...value };
    } else {
      sawV1 = true;
      const converted = convertServer(value, ctx, key, true);
      if (converted) v1Servers[key] = converted;
    }
  }

  if (!sawV1 && !hasLegacyTimeout) return;

  if (hasLegacyTimeout) {
    delete experimental!.mcp_timeout;
    const defaults = { catalog: legacyTimeout, execution: legacyTimeout };
    timeout = { ...defaults, ...ctx.merge(["mcp", "timeout"], defaults, timeout ?? {}) as Obj };
    ctx.change(
      "experimental.mcp_timeout",
      "mcp",
      "Moved to the default `mcp.timeout.catalog` and `mcp.timeout.execution`",
    );
  }

  const mergedServers = mergeNamed(v1Servers, servers, (legacy, native, name) => {
    const path = `mcp.servers.${name}`;
    const target = ["mcp", "servers", name];
    const original = src[name];
    const effective = isObj(legacy) && isObj(native) && isObj(original) &&
      original.enabled === true && !("disabled" in legacy) && "disabled" in native
      ? { ...legacy, disabled: false }
      : legacy;
    if (isObj(legacy) && isObj(native) && isStr(native.type) && legacy.type !== native.type) {
      ctx.warn(path, "mcp-type-conflict", "Kept the native transport and did not copy transport-specific fields from V1.");
      const shared = Object.fromEntries(Object.entries(effective as Obj).filter(([key]) => key === "timeout" || key === "disabled"));
      return ctx.merge(target, shared, native);
    }
    ctx.warn(path, "v1-v2-conflict", "Defined in both V1 and V2; missing fields are filled from V1.");
    return ctx.merge(target, effective, native);
  }) as Obj;

  const next: Obj = {};
  if (timeout) next.timeout = timeout;
  if (Object.keys(mergedServers).length || "servers" in src) next.servers = mergedServers;
  cfg.mcp = next;
}
