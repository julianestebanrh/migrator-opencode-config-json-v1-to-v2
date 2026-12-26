import { describe, expect, it } from "vitest";
import { migrateConfig } from "../src/core/migrate";
import type { MigrationOptions } from "../src/core/types";

// Official guide examples are migrated with the behavior-preserving extras off,
// so the output can be compared with the documentation verbatim.
const PLAIN: Partial<MigrationOptions> = { keepExternalDirectoryAsk: false, keepTodos: false };

function run(input: unknown, options: Partial<MigrationOptions> = PLAIN) {
  const res = migrateConfig(typeof input === "string" ? input : JSON.stringify(input), options);
  if (!res.ok) throw new Error(`parse failed: ${JSON.stringify(res.errors)}`);
  return { ...res, value: JSON.parse(res.output) as Record<string, any> };
}

describe("permissions and tools (guide: Permissions and tools)", () => {
  it("converts the documented rules with tool defaults before explicit rules", () => {
    const { value } = run({
      permission: { bash: { "git push *": "ask" }, edit: "allow" },
      tools: { websearch: false },
    });
    expect(value).toEqual({
      permissions: [
        { action: "websearch", resource: "*", effect: "deny" },
        { action: "shell", resource: "git push *", effect: "ask" },
        { action: "edit", resource: "*", effect: "allow" },
      ],
    });
  });

  it("renames task, write and patch", () => {
    const { value } = run({
      permission: { task: "deny", write: "ask", patch: { "src/*": "allow" } },
      tools: { bash: false },
    });
    expect(value.permissions).toEqual([
      { action: "shell", resource: "*", effect: "deny" },
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "ask" },
      { action: "edit", resource: "src/*", effect: "allow" },
    ]);
  });

  it("lets an explicit permission win over a tools entry for the same action", () => {
    const { value } = run({ tools: { bash: false, write: false }, permission: { bash: "allow" } });
    expect(value.permissions).toEqual([
      { action: "edit", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "allow" },
    ]);
  });

  it("drops actions V2 does not have and warns", () => {
    const res = run({ permission: { doom_loop: "ask", lsp: "allow", read: "allow" } });
    expect(res.value.permissions).toEqual([{ action: "read", resource: "*", effect: "allow" }]);
    expect(res.notices.filter((n) => n.code === "permission-action-removed")).toHaveLength(2);
  });

  it("supports a plain string permission and the wildcard key", () => {
    expect(run({ permission: "ask" }).value.permissions).toEqual([{ action: "*", resource: "*", effect: "ask" }]);
    expect(run({ permission: { "*": "ask", read: "allow" } }).value.permissions).toEqual([
      { action: "*", resource: "*", effect: "ask" },
      { action: "read", resource: "*", effect: "allow" },
    ]);
  });

  it("keeps ordered native rules and adds only missing legacy rules before them", () => {
    const { value } = run({
      permission: { bash: { "git *": "ask", "npm *": "ask" }, edit: "deny" },
      permissions: [
        { action: "shell", resource: "git *", effect: "deny" },
        { action: "edit", resource: "docs/*", effect: "allow" },
        { action: "shell", resource: "git *", effect: "ask" },
      ],
    });
    expect(value.permissions).toEqual([
      { action: "shell", resource: "npm *", effect: "ask" },
      { action: "edit", resource: "*", effect: "deny" },
      { action: "shell", resource: "git *", effect: "deny" },
      { action: "edit", resource: "docs/*", effect: "allow" },
      { action: "shell", resource: "git *", effect: "ask" },
    ]);
    expect(value.permission).toBeUndefined();
  });

  it("does not use V1 aliases to equate different native actions", () => {
    const permission = { bash: "deny" };
    const permissions = [
      { action: "bash", resource: "*", effect: "allow" },
      { action: "shell", resource: "git status", effect: "ask" },
    ];
    const { value } = run({ permission, permissions, agent: { reviewer: { permission } }, agents: { reviewer: { permissions } } });
    const expected = [{ action: "shell", resource: "*", effect: "deny" }, ...permissions];
    expect(value.permissions).toEqual(expected);
    expect(value.agents.reviewer.permissions).toEqual(expected);
  });

  it("does not discard a denial when a wildcard allow can match fewer actions", () => {
    const permission = { "*": "deny" };
    const permissions = [{ action: "*", resource: "*", effect: "allow" }];
    const { value } = run({ permission, permissions, agents: { reviewer: { permission, permissions } } });
    const expected = [{ action: "*", resource: "*", effect: "deny" }, ...permissions];
    expect(value.permissions).toEqual(expected);
    expect(value.agents.reviewer.permissions).toEqual(expected);
  });

  it("retains native wildcard layers that decide explicit-only actions", () => {
    const native = [
      { action: "*", resource: "*", effect: "ask" },
      { action: "*", resource: "*", effect: "allow" },
    ];
    const result = run({
      permission: "deny", permissions: native,
      agent: { reviewer: { permission: "deny" } }, agents: { reviewer: { permissions: native } },
    });
    expect(result.value.permissions).toEqual(native);
    expect(result.value.agents.reviewer.permissions).toEqual(native);
    expect(run(result.output).output).toBe(result.output);
  });

  it("keeps legacy tool defaults before explicit permission exceptions and native rules", () => {
    const { value } = run({
      tools: { bash: false }, permission: { bash: { "git status": "allow" } },
      permissions: [{ action: "shell", resource: "git diff", effect: "ask" }],
      agents: { reviewer: { tools: { read: true }, permission: "deny",
        permissions: [{ action: "read", resource: "docs/*", effect: "allow" }] } },
    });
    expect(value.permissions).toEqual([
      { action: "shell", resource: "*", effect: "deny" },
      { action: "shell", resource: "git status", effect: "allow" },
      { action: "shell", resource: "git diff", effect: "ask" },
    ]);
    expect(value.agents.reviewer.permissions).toEqual([
      { action: "read", resource: "*", effect: "allow" },
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "docs/*", effect: "allow" },
    ]);
  });

  it("keeps the external-directory fallback when a native rule covers only one pattern", () => {
    const native = { action: "external_directory", resource: "/tmp/example/*", effect: "allow" };
    const result = run({ permission: { edit: "deny" }, permissions: [native] }, { keepExternalDirectoryAsk: true });
    expect(result.value.permissions).toEqual([
      { action: "external_directory", resource: "*", effect: "ask" },
      { action: "edit", resource: "*", effect: "deny" },
      native,
    ]);
    expect(run(result.output).output).toBe(result.output);
  });

  it("does not emit an empty permissions array", () => {
    expect(run({ tools: {} }).value.permissions).toBeUndefined();
  });
});

describe("agents and modes (guide: Agents and modes)", () => {
  it("converts the documented example", () => {
    const { value } = run({
      agent: {
        reviewer: {
          prompt: "Review for correctness and missing tests.",
          model: "anthropic/claude-sonnet-5-5",
          variant: "high",
          disable: false,
          permission: { edit: "deny" },
        },
      },
    });
    expect(value).toEqual({
      agents: {
        reviewer: {
          system: "Review for correctness and missing tests.",
          model: "anthropic/claude-sonnet-5-5#high",
          disabled: false,
          permissions: [{ action: "edit", resource: "*", effect: "deny" }],
        },
      },
    });
  });

  it("renames maxSteps and turns the mode map into primary agents", () => {
    const { value } = run({ mode: { docs: { prompt: "Write docs", maxSteps: 5 } } });
    expect(value).toEqual({ agents: { docs: { system: "Write docs", steps: 5, mode: "primary" } } });
  });

  it("keeps an explicit mode and merges agent over mode entries", () => {
    const { value } = run({
      mode: { build: { prompt: "a", color: "#fff" } },
      agent: { build: { prompt: "b", mode: "all" } },
    });
    expect(value.agents.build).toEqual({ system: "b", color: "#fff", mode: "all" });
  });

  it("removes sampling options with a warning that carries the value", () => {
    const res = run({ agent: { a: { temperature: 0.2, top_p: 0.9, options: { x: 1 }, name: "a" } } });
    expect(res.value.agents.a).toEqual({});
    const codes = res.notices.map((n) => n.code);
    expect(codes.filter((c) => c === "agent-sampling-removed")).toHaveLength(3);
    expect(res.notices.find((n) => n.path === "agent.a.temperature")!.message).toContain("0.2");
    expect(codes).toContain("agent-name-ignored");
  });

  it("converts agent-level tools into permissions", () => {
    const { value } = run({ agent: { a: { tools: { write: false } } } });
    expect(value.agents.a.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }]);
  });

  it("converts missing fields within a mixed agent without overwriting native values", () => {
    const agent = { system: "v2", permission: { edit: "deny" }, prompt: "v1", disabled: false, disable: true };
    const { value } = run({ agents: { a: agent } });
    expect(value.agents.a).toEqual({ system: "v2", disabled: false, permissions: [{ action: "edit", resource: "*", effect: "deny" }] });
  });

  it("keeps the V2 entry when the same agent exists in both forms", () => {
    const res = run({ agent: { a: { prompt: "v1" } }, agents: { a: { system: "v2" } } });
    expect(res.value.agents.a).toEqual({ system: "v2" });
    expect(res.notices.some((n) => n.code === "v1-v2-conflict")).toBe(true);
  });

  it("canonicalizes legacy provider IDs in model references", () => {
    const { value } = run({ agent: { a: { model: "azure-cognitive-services/gpt-5", variant: "low" } } });
    expect(value.agents.a.model).toBe("azure/gpt-5#low");
  });
});

describe("simple renames", () => {
  it("snapshot → snapshots, attachment → media, reference → references", () => {
    const { value } = run({
      snapshot: false,
      attachment: { image: { auto_resize: true } },
      reference: { docs: "../docs" },
    });
    expect(value).toEqual({
      snapshots: false,
      media: { image: { auto_resize: true } },
      references: { docs: "../docs" },
    });
  });

  it("preserves key order", () => {
    const { value } = run({ a: 1, snapshot: true, b: 2, reference: {}, c: 3 });
    expect(Object.keys(value)).toEqual(["a", "snapshots", "b", "references", "c"]);
  });
});

describe("MCP servers (guide: MCP servers)", () => {
  it("converts the documented example", () => {
    const { value } = run({
      mcp: {
        playwright: { type: "local", command: ["npx", "@playwright/mcp"], enabled: true, timeout: 30000 },
      },
    });
    expect(value).toEqual({
      mcp: {
        servers: {
          playwright: {
            type: "local",
            command: ["npx", "@playwright/mcp"],
            timeout: { catalog: 30000, execution: 30000 },
          },
        },
      },
    });
  });

  it("inverts enabled:false into disabled:true", () => {
    const { value } = run({ mcp: { s: { type: "remote", url: "https://x", enabled: false } } });
    expect(value.mcp.servers.s).toEqual({ type: "remote", url: "https://x", disabled: true });
  });

  it("uses snake_case OAuth fields and keeps oauth:false", () => {
    const { value } = run({
      mcp: {
        a: { type: "remote", url: "https://a", oauth: { clientId: "i", clientSecret: "s", callbackPort: 1, redirectUri: "u", scope: "x" } },
        b: { type: "remote", url: "https://b", oauth: false },
      },
    });
    expect(value.mcp.servers.a.oauth).toEqual({ client_id: "i", client_secret: "s", callback_port: 1, redirect_uri: "u", scope: "x" });
    expect(value.mcp.servers.b.oauth).toBe(false);
  });

  it("moves experimental.mcp_timeout to the default catalog and execution timeouts", () => {
    const { value } = run({ experimental: { mcp_timeout: 45000 } });
    expect(value).toEqual({ mcp: { timeout: { catalog: 45000, execution: 45000 } } });
  });

  it("drops untyped enabled-only entries with a warning", () => {
    const res = run({ mcp: { s: { enabled: false }, ok: { type: "local", command: ["x"] } } });
    expect(Object.keys(res.value.mcp.servers)).toEqual(["ok"]);
    expect(res.notices.some((n) => n.code === "mcp-untyped-entry")).toBe(true);
  });

  it("supports mixed V1 and V2 members inside mcp", () => {
    const { value } = run({
      mcp: {
        timeout: { startup: 1000 },
        servers: { v2: { type: "local", command: ["a"] } },
        v1: { type: "local", command: ["b"], enabled: false },
      },
    });
    expect(value.mcp).toEqual({
      timeout: { startup: 1000 },
      servers: { v1: { type: "local", command: ["b"], disabled: true }, v2: { type: "local", command: ["a"] } },
    });
  });

  it("treats a V1 server literally named `servers` as a server", () => {
    const { value } = run({ mcp: { servers: { type: "local", command: ["x"] } } });
    expect(value.mcp.servers.servers).toEqual({ type: "local", command: ["x"] });
  });

  it("leaves an already-native mcp block alone", () => {
    const res = run({ mcp: { servers: { s: { type: "local", command: ["x"], disabled: true } } } });
    expect(res.alreadyCompatible).toBe(true);
  });
});

describe("compaction (guide: Compaction)", () => {
  it("converts the documented example", () => {
    const { value } = run({ compaction: { preserve_recent_tokens: 8000, reserved: 20000 } });
    expect(value).toEqual({ compaction: { keep: { tokens: 8000 }, buffer: 20000 } });
  });

  it("drops tail_turns and prune with a warning, keeps auto", () => {
    const res = run({ compaction: { auto: false, tail_turns: 2, prune: true } });
    expect(res.value.compaction).toEqual({ auto: false });
    expect(res.notices.filter((n) => n.code === "compaction-field-removed")).toHaveLength(2);
  });
});

describe("skills, commands, plugins", () => {
  it("combines skills paths and urls (guide: Skills)", () => {
    const { value } = run({ skills: { paths: ["./team-skills"], urls: ["https://example.com/skills/"] } });
    expect(value).toEqual({ skills: ["./team-skills", "https://example.com/skills/"] });
  });

  it("converts the documented command example (guide: Commands)", () => {
    const { value } = run({
      command: {
        review: { template: "Review the current changes.", model: "anthropic/claude-sonnet-5-5", variant: "high", subtask: true },
      },
    });
    expect(value).toEqual({
      commands: {
        review: { template: "Review the current changes.", model: "anthropic/claude-sonnet-5-5#high", subagent: true },
      },
    });
  });

  it("converts the documented plugin example (guide: Plugins)", () => {
    const res = run({ plugin: ["opencode-example-plugin", ["./plugin/local.ts", { enabled: true }]] });
    expect(res.value).toEqual({
      plugins: ["opencode-example-plugin", { package: "./plugin/local", options: { enabled: true } }],
    });
    expect(res.notices.some((n) => n.code === "plugins-must-be-ported")).toBe(true);
    expect(res.notices.some((n) => n.code === "plugin-local-directory")).toBe(true);
  });
});

describe("providers and models (guide: Providers, Models and variants)", () => {
  it("converts the documented provider example", () => {
    const { value } = run({
      provider: {
        acme: {
          npm: "@ai-sdk/openai-compatible",
          api: "https://llm.example.com/v1",
          options: { apiKey: "{env:ACME_API_KEY}" },
        },
      },
    });
    expect(value).toEqual({
      providers: {
        acme: {
          package: "aisdk:@ai-sdk/openai-compatible",
          settings: { baseURL: "https://llm.example.com/v1", apiKey: "{env:ACME_API_KEY}" },
        },
      },
    });
  });

  it("splits options into settings, headers and compatibility", () => {
    const { value } = run({
      provider: { p: { options: { baseURL: "https://b", headers: { "x-a": "1" }, setCacheKey: true, timeout: 1000 } } },
    });
    expect(value.providers.p).toEqual({
      settings: { baseURL: "https://b", timeout: 1000 },
      headers: { "x-a": "1" },
      compatibility: { supportsPromptCacheKey: true },
    });
  });

  it("lets options.baseURL override api, as V1 did", () => {
    const { value } = run({ provider: { p: { api: "https://a", options: { baseURL: "https://b" } } } });
    expect(value.providers.p.settings.baseURL).toBe("https://b");
  });

  it("warns on a package that is not a recognizable AI SDK package", () => {
    const res = run({ provider: { p: { npm: "some-custom-pkg" } } });
    expect(res.value.providers.p.package).toBe("some-custom-pkg");
    expect(res.notices.some((n) => n.code === "provider-package-unknown")).toBe(true);
  });

  it("renames legacy provider IDs", () => {
    const { value } = run({
      model: "google-vertex-anthropic/claude-x",
      provider: { "azure-cognitive-services": { options: { apiKey: "k" } } },
      enabled_providers: ["google-vertex-anthropic", "openai"],
    });
    expect(value.providers.azure).toEqual({ settings: { apiKey: "k" } });
    expect(value.model).toBe("google-vertex/claude-x");
    expect(value.enabled_providers).toEqual(["google-vertex", "openai"]);
  });

  it("keeps the legacy ID and warns when the canonical one is already defined", () => {
    const res = run({ provider: { "azure-cognitive-services": {}, azure: {} } });
    expect(Object.keys(res.value.providers)).toEqual(["azure-cognitive-services", "azure"]);
    expect(res.notices.some((n) => n.code === "provider-id-collision")).toBe(true);
  });

  it("converts models: id, capabilities, status, cost, options", () => {
    const { value } = run({
      provider: {
        p: {
          models: {
            m: {
              id: "real-id",
              name: "M",
              release_date: "2026-01-01",
              tool_call: true,
              modalities: { input: ["text", "image"], output: ["text"] },
              status: "deprecated",
              cost: { input: 1, output: 2, cache_read: 0.1, cache_write: 0.5 },
              limit: { context: 1000, output: 100 },
              options: { reasoningEffort: "high" },
            },
          },
        },
      },
    });
    expect(value.providers.p.models.m).toEqual({
      modelID: "real-id",
      name: "M",
      releaseDate: "2026-01-01",
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      disabled: true,
      cost: { input: 1, output: 2, cache: { read: 0.1, write: 0.5 } },
      limit: { context: 1000, output: 100 },
      settings: { reasoningEffort: "high" },
    });
  });

  it("drops model fields V2 ignores", () => {
    const res = run({
      provider: { p: { models: { m: { reasoning: true, attachment: true, temperature: true, experimental: true, status: "beta", interleaved: true } } } },
    });
    expect(res.value.providers.p.models.m).toEqual({});
    expect(res.notices.filter((n) => n.code === "model-field-ignored")).toHaveLength(6);
  });

  it("converts the documented variants example", () => {
    const { value } = run({ provider: { p: { models: { m: { variants: { high: { reasoningEffort: "high" } } } } } } });
    expect(value.providers.p.models.m.variants).toEqual([{ id: "high", settings: { reasoningEffort: "high" } }]);
  });

  it("removes disabled variants with a warning", () => {
    const res = run({ provider: { p: { models: { m: { variants: { low: { disabled: true }, high: { effort: 1 } } } } } } });
    expect(res.value.providers.p.models.m.variants).toEqual([{ id: "high", settings: { effort: 1 } }]);
    expect(res.notices.some((n) => n.code === "variant-disabled")).toBe(true);
  });

  it("removes provider id, whitelist and blacklist with warnings", () => {
    const res = run({ provider: { p: { id: "p", whitelist: ["a"], blacklist: ["b"], name: "P" } } });
    expect(res.value.providers.p).toEqual({ name: "P" });
    expect(res.notices.filter((n) => n.code === "provider-field-ignored")).toHaveLength(3);
  });

  it("fills native provider and model objects with their converted legacy fields", () => {
    const provider = {
      package: "aisdk:@ai-sdk/openai", npm: "@ai-sdk/anthropic",
      settings: { apiKey: "native" }, options: { apiKey: "legacy", timeout: 1000 },
      models: { m: { capabilities: { tools: false }, tool_call: true, modalities: { input: ["text"] },
        cost: { cache: { read: 2 }, cache_read: 1, cache_write: 3 } } },
    };
    expect(run({ providers: { p: provider } }).value.providers.p).toEqual({
      package: "aisdk:@ai-sdk/openai", settings: { apiKey: "native", timeout: 1000 },
      models: { m: { capabilities: { tools: false, input: ["text"] }, cost: { cache: { read: 2, write: 3 } } } },
    });
  });
});

describe("mixed V1/V2 config", () => {
  it("canonicalizes legacy model aliases without rewriting native model references", () => {
    const { value } = run({
      agent: {
        migrate: { model: "azure-cognitive-services/gpt-5", system: "native field" },
        keep: { model: "azure-cognitive-services/legacy" },
      },
      agents: { keep: { model: "azure-cognitive-services/native" } },
      command: { migrate: { model: "google-vertex-anthropic/claude", subagent: false } },
      commands: { keep: { model: "google-vertex-anthropic/native" } },
    });
    expect(value.agents).toEqual({
      migrate: { model: "azure/gpt-5", system: "native field" },
      keep: { model: "azure-cognitive-services/native" },
    });
    expect(value.commands).toEqual({
      migrate: { model: "google-vertex/claude", subagent: false },
      keep: { model: "google-vertex-anthropic/native" },
    });
  });

  it.each([true, false])("merges named agents regardless of key order (native first: %s)", (nativeFirst) => {
    const native = { agents: { a: { system: "native", permissions: [{ action: "read", resource: "*", effect: "ask" }] }, b: {} } };
    const legacy = { agent: { a: { prompt: "legacy", description: "keep", permission: { read: "deny", edit: "deny" } }, c: {} } };
    const res = run(nativeFirst ? { ...native, ...legacy } : { ...legacy, ...native });
    expect(res.value).toEqual({ agents: {
      a: { system: "native", description: "keep", permissions: [
        { action: "edit", resource: "*", effect: "deny" }, { action: "read", resource: "*", effect: "ask" },
      ] }, b: {}, c: {},
    } });
    expect(run(res.output).alreadyCompatible).toBe(true);
    expect(run(res.output).output).toBe(res.output);
  });

  it("fills commands, same-type MCP servers and moved object settings without replacing native values", () => {
    const { value } = run({
      command: { a: { template: "legacy", subtask: true, description: "keep" } },
      commands: { a: { template: "native", subagent: false } },
      mcp: {
        remote: { type: "remote", url: "https://legacy.example", enabled: false, timeout: 30, oauth: { clientId: "legacy", callbackPort: 1234 } },
        servers: { remote: { type: "remote", url: "https://native.example", disabled: false, timeout: { catalog: 10 }, oauth: { client_id: "native" } } },
      },
      attachment: { image: { auto_resize: true } }, media: { image: { auto_resize: false }, audio: {} },
      reference: { extra: "../extra", docs: "../legacy" }, references: { docs: "../native" },
      compaction: { preserve_recent_tokens: 8000, keep: { turns: 3 }, reserved: 20, buffer: 0 },
      instructions: ["AGENTS.md"],
    });
    expect(value).toEqual({
      commands: { a: { template: "native", subagent: false, description: "keep" } },
      mcp: { servers: { remote: { type: "remote", url: "https://native.example", disabled: false,
        timeout: { catalog: 10, execution: 30 }, oauth: { client_id: "native", callback_port: 1234 } } } },
      media: { image: { auto_resize: false }, audio: {} }, references: { extra: "../extra", docs: "../native" },
      compaction: { keep: { turns: 3, tokens: 8000 }, buffer: 0 }, instructions: ["AGENTS.md"],
    });
  });

  it("keeps native and unknown OAuth fields when converting a mixed native server", () => {
    const { value } = run({ mcp: { servers: { s: {
      type: "remote", url: "https://example.com", timeout: 10,
      oauth: { clientId: "old", client_id: "native", extra: "keep" },
    } } } });
    expect(value.mcp.servers.s.oauth).toEqual({ client_id: "native", extra: "keep" });
    expect(value.mcp.servers.s.timeout).toEqual({ catalog: 10, execution: 10 });
    expect(run(value).value).toEqual(value);
  });

  it("does not copy MCP transport-specific fields into a different native transport", () => {
    const res = run({ mcp: {
      s: { type: "local", command: ["helper"], environment: { TEST: "value" }, timeout: 10 },
      servers: { s: { type: "remote", url: "https://example.com" } },
    } });
    expect(res.value.mcp.servers.s).toEqual({
      type: "remote", url: "https://example.com", timeout: { catalog: 10, execution: 10 },
    });
    expect(res.notices).toEqual(expect.arrayContaining([expect.objectContaining({ path: "mcp.servers.s", code: "mcp-type-conflict" })]));
  });

  it("preserves explicit native null and zero while filling missing settings", () => {
    const { value } = run({
      reference: { a: "old", b: "keep" }, references: { a: null },
      compaction: { preserve_recent_tokens: 700, keep: { turns: 0 }, reserved: 15, buffer: 0 },
    });
    expect(value.references).toEqual({ a: null, b: "keep" });
    expect(value.compaction).toEqual({ keep: { turns: 0, tokens: 700 }, buffer: 0 });
    expect(run(value).value).toEqual(value);
  });

  it("merges named plugin entries and model variants without duplicating identities", () => {
    const { value } = run({
      plugin: [["shared", { retries: 2, enabled: true }], "legacy-only"],
      plugins: [{ package: "shared", options: { enabled: false } }, "native-only"],
      provider: { p: { models: { m: { variants: { shared: { a: 1, b: 2 }, low: { a: 3 } } } } } },
      providers: { p: { models: { m: { variants: [{ id: "shared", settings: { a: 0 } }, { id: "high" }] } } } },
    });
    expect(value.plugins).toEqual([{ package: "shared", options: { retries: 2, enabled: false } }, "native-only", "legacy-only"]);
    expect(value.providers.p.models.m.variants).toEqual([
      { id: "shared", settings: { a: 0, b: 2 } }, { id: "high" }, { id: "low", settings: { a: 3 } },
    ]);
  });
});

describe("top-level fields (guide: Supported fields without direct native equivalents)", () => {
  it("maps autoupdate to update", () => {
    expect(run({ autoupdate: false }).value).toEqual({ update: "disable" });
    expect(run({ autoupdate: true }).value).toEqual({ update: "auto" });
    expect(run({ autoupdate: "notify" }).value).toEqual({ update: "notify" });
  });

  it("maps autoshare to share", () => {
    expect(run({ autoshare: true }).value).toEqual({ share: "auto" });
    expect(run({ autoshare: false }).value).toEqual({});
    expect(run({ share: "manual", autoshare: true }).value).toEqual({ share: "manual" });
  });

  it("moves small_model to agents.title.model", () => {
    expect(run({ small_model: "anthropic/claude-haiku-5-5" }).value).toEqual({
      agents: { title: { model: "anthropic/claude-haiku-5-5" } },
    });
  });

  it("moves subagent_depth under experimental", () => {
    expect(run({ subagent_depth: 3 }).value).toEqual({ experimental: { subagent_depth: 3 } });
  });

  it("removes logLevel and server with warnings", () => {
    const res = run({ logLevel: "DEBUG", server: { port: 4096 }, model: "a/b" });
    expect(res.value).toEqual({ model: "a/b" });
    const warning = res.notices.find((n) => n.path === "logLevel")!;
    expect(warning.message).toContain("OPENCODE_LOG_LEVEL=DEBUG");
  });

  it("removes ignored experimental flags and drops an empty experimental block", () => {
    const res = run({ experimental: { batch_tool: true, openTelemetry: true, primary_tools: ["x"], continue_loop_on_deny: true } });
    expect(res.value).toEqual({});
  });

  it("passes unchanged fields through", () => {
    const keep = {
      $schema: "https://opencode.ai/config.json",
      shell: "/bin/zsh",
      model: "anthropic/claude-sonnet-5-5",
      default_agent: "build",
      watcher: { ignore: ["dist/**"] },
      formatter: true,
      instructions: ["CONTRIBUTING.md"],
      tool_output: { max_lines: 2000 },
    };
    const res = run(keep);
    expect(res.alreadyCompatible).toBe(true);
    expect(res.value).toEqual(keep);
  });
});

describe("behavior-preserving extras", () => {
  it("adds external_directory: ask first, so user rules still override it", () => {
    const { value } = run({ permission: { edit: "allow" } }, { keepExternalDirectoryAsk: true });
    expect(value.permissions).toEqual([
      { action: "external_directory", resource: "*", effect: "ask" },
      { action: "edit", resource: "*", effect: "allow" },
    ]);
  });

  it("does not add it when the config already decides external_directory", () => {
    const { value } = run({ permission: { external_directory: "allow" } }, { keepExternalDirectoryAsk: true });
    expect(value.permissions).toEqual([{ action: "external_directory", resource: "*", effect: "allow" }]);
  });

  it("is on by default", () => {
    const res = migrateConfig(JSON.stringify({ snapshot: true }));
    expect(res.ok && JSON.parse(res.output).permissions).toEqual([
      { action: "external_directory", resource: "*", effect: "ask" },
    ]);
  });

  it("never touches a file that needed no migration", () => {
    const res = run({ model: "a/b" }, { keepExternalDirectoryAsk: true, keepTodos: true });
    expect(res.alreadyCompatible).toBe(true);
    expect(res.value).toEqual({ model: "a/b" });
  });

  it("can keep todos on through experimental.todo", () => {
    const { value } = run({ snapshot: true }, { keepExternalDirectoryAsk: false, keepTodos: true });
    expect(value.experimental).toEqual({ todo: true });
  });
});

describe("input handling", () => {
  it("accepts comments and trailing commas, and warns that comments are dropped", () => {
    const res = run(`{
      // my model
      "model": "a/b", /* inline */
      "snapshot": false,
    }`);
    expect(res.value).toEqual({ model: "a/b", snapshots: false });
    expect(res.notices.some((n) => n.code === "comments-dropped")).toBe(true);
  });

  it("strips a UTF-8 BOM", () => {
    expect(run("\uFEFF{\"snapshot\": true}").value).toEqual({ snapshots: true });
  });

  it("reports syntax errors with line and column", () => {
    const res = migrateConfig('{\n  "model": \n}');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0]).toMatchObject({ line: expect.any(Number), column: expect.any(Number) });
  });

  it("rejects a non-object root", () => {
    const res = migrateConfig("[]");
    expect(res.ok).toBe(false);
  });

  it("does not mutate across runs (no shared state)", () => {
    const input = JSON.stringify({ permission: { bash: "ask" } });
    expect(migrateConfig(input).ok && migrateConfig(input)).toEqual(migrateConfig(input));
  });
});

describe("idempotency", () => {
  const FULL_V1 = {
    $schema: "https://opencode.ai/config.json",
    model: "azure-cognitive-services/gpt-5",
    small_model: "anthropic/claude-haiku-5-5",
    autoupdate: "notify",
    autoshare: true,
    snapshot: false,
    attachment: { image: { auto_resize: true } },
    reference: { docs: "../docs" },
    permission: { bash: { "git push *": "ask" }, edit: "allow" },
    tools: { websearch: false },
    agent: { reviewer: { prompt: "p", model: "anthropic/claude-sonnet-5-5", variant: "high", permission: { edit: "deny" }, maxSteps: 4 } },
    mode: { plan2: { prompt: "plan" } },
    command: { review: { template: "t", subtask: true } },
    mcp: { a: { type: "local", command: ["x"], enabled: false, timeout: 100 } },
    compaction: { preserve_recent_tokens: 1, reserved: 2, prune: true },
    skills: { paths: ["./a"], urls: ["https://b"] },
    plugin: ["p", ["./local.ts", { a: 1 }]],
    provider: { acme: { npm: "@ai-sdk/openai-compatible", api: "https://x", options: { apiKey: "k" }, models: { m: { id: "x", tool_call: true, variants: { high: { e: 1 } } } } } },
    experimental: { mcp_timeout: 10, batch_tool: true },
    logLevel: "INFO",
  };

  it("migrating the output again changes nothing", () => {
    const first = run(FULL_V1, { keepExternalDirectoryAsk: true, keepTodos: true });
    const second = migrateConfig(first.output);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.changes).toEqual([]);
      expect(second.alreadyCompatible).toBe(true);
      expect(second.output).toBe(first.output);
    }
  });

  it("leaves no V1-only keys behind", () => {
    const { value } = run(FULL_V1);
    for (const key of ["agent", "mode", "command", "provider", "plugin", "reference", "snapshot", "attachment", "permission", "tools", "autoupdate", "autoshare", "small_model", "logLevel"]) {
      expect(value).not.toHaveProperty(key);
    }
  });
});
