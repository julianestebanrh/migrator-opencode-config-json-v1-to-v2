import { describe, expect, it } from "vitest";
import { migrateConfig } from "../src/core/migrate";
import { configDiff, diffRowMarker, reviewValueDiff } from "../src/renderer/property-diff";

const before = "hidden start\ncontext A\ncontext B\nold\ncontext C\ncontext D\nhidden end";
const after = before.replace("old", "new");
const hunk = [
  { type: "fold", count: 1 },
  { type: "same", text: "context A" },
  { type: "same", text: "context B" },
  { type: "del", text: "old" },
  { type: "add", text: "new" },
  { type: "same", text: "context C" },
  { type: "same", text: "context D" },
  { type: "fold", count: 1 },
];

describe("property diff previews", () => {
  it("compares the Review values in V2-to-V1 order and folds distant lines", () => {
    expect(reviewValueDiff(before, after)).toEqual(hunk);
    expect(reviewValueDiff("allow", "ask")).toBeUndefined();
  });

  it("labels each changed Review row with its source version", () => {
    const markers = reviewValueDiff(before, after)!
      .flatMap(row => row.type === "fold" ? [] : [diffRowMarker(row.type, "review")]);
    expect(markers).toEqual(["", "", "− V2", "+ V1", "", ""]);
  });

  it("keeps signs without version labels in both Diff views", () => {
    for (const view of ["json", "property"] as const) {
      expect(diffRowMarker("del", view)).toBe("−");
      expect(diffRowMarker("add", view)).toBe("+");
      expect(diffRowMarker("same", view)).toBe("");
    }
  });

  it("compares decoded strings at the exact config path and keeps other JSON changes", () => {
    const baseline = JSON.stringify({ "agent.system": before, agent: { system: before }, model: "old" }, null, 2);
    const output = JSON.stringify({ "agent.system": before, agent: { system: after }, model: "new" }, null, 2);
    const preview = configDiff(baseline, output);

    expect(preview.properties).toEqual([{ path: ["agent", "system"], rows: hunk }]);
    expect(preview.jsonRows.filter(row => row.type === "add" || row.type === "del")).toEqual([
      { type: "del", text: '  "model": "old"' },
      { type: "add", text: '  "model": "new"' },
    ]);
    expect(JSON.parse(output)).toEqual({ "agent.system": before, agent: { system: after }, model: "new" });
  });

  it("summarizes both paths when a legacy multiline value is removed", () => {
    const lines = Array.from({ length: 543 }, (_, i) => `Instruction ${i + 1}`);
    const v2 = lines.join("\n");
    lines[499] = "Updated instruction 500";
    const v1 = lines.join("\n");
    const input = JSON.stringify({ agent: { demo: { prompt: v1 } }, agents: { demo: { system: v2 } } });
    const initial = migrateConfig(input);
    if (!initial.ok) throw Error("Fixture should migrate");
    const conflict = initial.conflicts.find(c => c.path.join(".") === "agents.demo.system")!;
    const selected = migrateConfig(input, {}, new Map([[conflict.id, "v1"]]));
    if (!selected.ok) throw Error("Fixture should migrate with the V1 value");

    const { jsonRows, properties } = configDiff(selected.baseline, selected.output);
    expect(properties[0]?.rows.filter(row => row.type === "del" || row.type === "add")).toEqual([
      { type: "del", text: "Instruction 500" },
      { type: "add", text: "Updated instruction 500" },
    ]);
    expect(jsonRows).toContainEqual({ type: "del", text: '      "prompt": "[multiline text]"' });
    expect(jsonRows).toContainEqual({ type: "same", text: '      "system": "[multiline text]"' });
    expect(JSON.parse(selected.output).agents.demo.system).toBe(v1);
  });
});
