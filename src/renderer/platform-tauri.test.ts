import { afterEach, expect, it, vi } from "vitest";
import { platform } from "./platform-tauri";

const options = { keepExternalDirectoryAsk: false, keepTodos: false };

afterEach(() => vi.unstubAllGlobals());

it("keeps standard migration replies as JSON objects", async () => {
  const reply = { ok: false, errors: [] };
  const invoke = vi.fn().mockResolvedValue(reply);
  vi.stubGlobal("window", { __TAURI__: { core: { invoke } } });
  const text = "{}";
  expect(await platform.migrate(text, options, new Map())).toBe(reply);
  expect(invoke).toHaveBeenCalledWith("migrate_config", { text, options, choices: {} });
});

it("decodes escaped surrogate units in conflict values without changing their ID", async () => {
  const id = String.raw`["agents","a\ud800","system"]`;
  const reply = String.raw`{"ok":true,"output":"{}","baseline":"{}","changes":[],"notices":[],"conflicts":[{"id":"[\"agents\",\"a\\ud800\",\"system\"]","path":["agents","a\ud800","system"],"v1":"\udc00","v2":"native","selected":"v1","origin":"merge"}],"alreadyCompatible":false}`;
  const invoke = vi.fn().mockResolvedValue(reply);
  vi.stubGlobal("window", { __TAURI__: { core: { invoke } } });
  const result = await platform.migrate("{}", options, new Map([[id, "v1"]]));
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const conflict = result.conflicts[0]!;
  expect(conflict.id).toBe(id);
  expect(conflict.path[1]!.charCodeAt(1)).toBe(0xd800);
  expect((conflict.v1 as string).charCodeAt(0)).toBe(0xdc00);
  expect(invoke).toHaveBeenCalledWith("migrate_config", { text: "{}", options, choices: { [id]: "v1" } });
});
