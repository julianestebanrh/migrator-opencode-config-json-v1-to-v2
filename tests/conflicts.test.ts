import { expect, it } from "vitest";
import { migrateConfig } from "../src/core/migrate";
import type { ConflictChoices } from "../src/core/types";

const plain = { keepExternalDirectoryAsk: false, keepTodos: false };
function migrate(value: unknown, choices?: ConflictChoices) {
  const res = migrateConfig(JSON.stringify(value), plain, choices);
  if (!res.ok) throw Error("Invalid fixture");
  return res;
}

it("keeps the canonical system key and previews either value independently", () => {
  const input = {
    agent: { "gentle-ai-worker": { prompt: "123456", description: "Keep this" }, "worker.alt": { prompt: "same" } },
    agents: { "gentle-ai-worker": { system: "123" }, "worker.alt": { system: "same" } },
  };
  const initial = migrate(input);
  expect(initial.conflicts).toEqual([expect.objectContaining({
    path: ["agents", "gentle-ai-worker", "system"], v1: "123456", v2: "123", selected: "v2",
  })]);
  expect(JSON.parse(initial.output)).toEqual({ agents: {
    "gentle-ai-worker": { system: "123", description: "Keep this" }, "worker.alt": { system: "same" },
  } });
  const selected = migrate(input, new Map([[initial.conflicts[0]!.id, "v1"]]));
  expect(selected.conflicts[0]!.selected).toBe("v1");
  expect(JSON.parse(selected.output)).toEqual({ agents: {
    "gentle-ai-worker": { system: "123456", description: "Keep this" }, "worker.alt": { system: "same" },
  } });
  expect(selected.baseline).toBe(initial.baseline);
  expect(migrate(JSON.parse(selected.output)).conflicts).toEqual([]);
});

it("offers canonical choices inside mixed records, moved fields, and named lists", () => {
  const input = {
    agents: { a: { prompt: "legacy", system: "native", disable: true, disabled: false } },
    autoupdate: false, update: "auto",
    compaction: { preserve_recent_tokens: 100, keep: { tokens: 200 } },
    plugin: [["x", { enabled: false }]], plugins: [{ package: "x", options: { enabled: true } }],
  };
  const first = migrate(input);
  expect(first.conflicts.map(c => c.path.join(".")).sort()).toEqual([
    "agents.a.disabled", "agents.a.system", "compaction.keep.tokens", "plugins.x.options.enabled", "update",
  ]);
  const output = migrate(input, new Map(first.conflicts.map(c => [c.id, "v1"])));
  expect(JSON.parse(output.output)).toEqual({
    agents: { a: { system: "legacy", disabled: true } }, update: "disable",
    compaction: { keep: { tokens: 100 } }, plugins: [{ package: "x", options: { enabled: false } }],
  });
});

it("changes only the selected permission effect without moving native rules", () => {
  const native = [
    { action: "shell", resource: "*", effect: "allow" },
    { action: "shell", resource: "git status", effect: "ask" },
  ];
  const input = { permission: { bash: "deny" }, permissions: native };
  const first = migrate(input);
  expect(JSON.parse(first.output).permissions).toEqual(native);
  expect(first.conflicts).toEqual([expect.objectContaining({ v1: "deny", v2: "allow", selected: "v2" })]);
  const second = migrate(input, new Map([[first.conflicts[0]!.id, "v1"]]));
  expect(JSON.parse(second.output).permissions).toEqual([{ ...native[0], effect: "deny" }, native[1]]);
});

it("keeps one stable comparison when several aliases lead to the same output key", () => {
  const input = {
    agent: { a: { prompt: "singular" } },
    agents: { a: { prompt: "mixed", system: "native" } },
  };
  const first = migrate(input);
  expect(first.conflicts).toHaveLength(1);
  const [choice] = first.conflicts;
  const second = migrate(input, new Map([[choice!.id, "v1"]]));
  expect(second.conflicts).toEqual([{ ...choice, selected: "v1" }]);
  expect(JSON.parse(second.output).agents.a).toEqual({ system: "singular" });
});

it("handles literal dotted keys and does not offer incompatible transports", () => {
  const input = {
    provider: { "a.b": { options: { timeout: 100 } } },
    providers: { "a.b": { settings: { timeout: 200 } } },
    mcp: {
      build: { type: "local", command: ["build"], timeout: 20 },
      servers: { build: { type: "remote", url: "https://example.invalid", timeout: { catalog: 10 } } },
    },
  };
  const first = migrate(input);
  expect(first.conflicts.map(c => c.path)).toEqual([
    ["mcp", "servers", "build", "timeout", "catalog"], ["providers", "a.b", "settings", "timeout"],
  ]);
  const second = migrate(input, new Map(first.conflicts.map(c => [c.id, "v1"])));
  expect(JSON.parse(second.output)).toEqual({
    providers: { "a.b": { settings: { timeout: 100 } } },
    mcp: { servers: { build: { type: "remote", url: "https://example.invalid", timeout: { catalog: 20, execution: 20 } } } },
  });
});

it("selects only the last exact permission duplicate, leaving agent scope unchanged", () => {
  const native = [
    { action: "shell", resource: "*", effect: "allow" },
    { action: "shell", resource: "git *", effect: "deny" },
    { action: "shell", resource: "*", effect: "ask" },
  ];
  const source = JSON.stringify({
    permission: { bash: "deny" }, permissions: native,
    agent: { a: { permission: { bash: "allow" } } }, agents: { a: { permissions: native } },
  });
  const defaults = migrateConfig(source, plain);
  if (!defaults.ok) throw Error("Invalid fixture");
  expect(defaults.conflicts).toHaveLength(2);
  const selected = defaults.conflicts.find(c => JSON.stringify(c.path) === JSON.stringify(["permissions", "shell", "*", "effect"]));
  expect(selected).toBeDefined();
  const result = migrateConfig(source, plain, new Map([[selected!.id, "v1"]]));
  if (!result.ok) throw Error("Invalid fixture");
  const output = JSON.parse(result.output);
  expect(output.permissions).toEqual(native.map((rule, index) => index === 2 ? { ...rule, effect: "deny" } : rule));
  expect(output.agents.a.permissions).toEqual(native);
  expect(result.baseline).toBe(defaults.baseline);
});
it("does not offer permission array replacement for overlapping selectors", () => {
  const native = [{ action: "shell", resource: "*", effect: "allow" }, { action: "shell", resource: "git status", effect: "ask" }];
  const result = migrateConfig(JSON.stringify({ permission: { bash: { "git *": "deny" } }, permissions: native }), plain);
  if (!result.ok) throw Error("Invalid fixture");
  expect(result.conflicts).toEqual([]);
  expect(JSON.parse(result.output).permissions).toEqual([{ action: "shell", resource: "git *", effect: "deny" }, ...native]);
});
