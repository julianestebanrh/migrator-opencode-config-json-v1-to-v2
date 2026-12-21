import type { Obj } from "../types";
import { Ctx, isObj, isStr } from "../util";

const OAUTH_KEYS: Record<string, string> = {
  clientId: "client_id",
  clientSecret: "client_secret",
  callbackPort: "callback_port",
  redirectUri: "redirect_uri",
};

function convertServer(name: string, server: unknown, ctx: Ctx): Obj | null {
  const path = `mcp.${name}`;
  if (!isObj(server)) {
    ctx.warn(path, "mcp-invalid", "Expected a server object; the entry was removed.");
    return null;
  }
  if (!isStr(server.type)) {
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
        if (value === false) out.disabled = true;
        break;
      case "timeout":
        out.timeout = typeof value === "number" ? { catalog: value, execution: value } : value;
        break;
      case "oauth":
        out.oauth = isObj(value)
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [OAUTH_KEYS[k] ?? k, v]))
          : value;
        break;
      default:
        out[key] = value;
    }
  }
  ctx.change(path, "mcp", `Moved to \`mcp.servers.${name}\``);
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
      servers = value;
    } else if (key === "timeout" && isObj(value) && !isStr(value.type)) {
      timeout = { ...value };
    } else {
      sawV1 = true;
      const converted = convertServer(key, value, ctx);
      if (converted) v1Servers[key] = converted;
    }
  }

  if (!sawV1 && !hasLegacyTimeout) return;

  if (hasLegacyTimeout) {
    delete experimental!.mcp_timeout;
    timeout = { catalog: legacyTimeout, execution: legacyTimeout, ...timeout };
    ctx.change(
      "experimental.mcp_timeout",
      "mcp",
      "Moved to the default `mcp.timeout.catalog` and `mcp.timeout.execution`",
    );
  }

  const mergedServers: Obj = { ...v1Servers };
  for (const [name, value] of Object.entries(servers)) {
    if (name in v1Servers) {
      ctx.warn(`mcp.servers.${name}`, "v1-v2-conflict", "Defined in both V1 and V2 form; the native V2 entry was kept.");
    }
    mergedServers[name] = value;
  }

  const next: Obj = {};
  if (timeout) next.timeout = timeout;
  if (Object.keys(mergedServers).length || "servers" in src) next.servers = mergedServers;
  cfg.mcp = next;
}
