import { describe, expect, it } from "vitest";
import { diffLines } from "../src/core/diff";

const summary = (a: string, b: string) => diffLines(a, b).map((l) => `${l.type[0]}:${l.text}`);

describe("diffLines", () => {
  it("returns only same-lines for identical input", () => {
    expect(summary("a\nb", "a\nb")).toEqual(["s:a", "s:b"]);
  });

  it("detects additions, deletions and replacements", () => {
    expect(summary("a\nb\nc", "a\nx\nc")).toEqual(["s:a", "d:b", "a:x", "s:c"]);
    expect(summary("a\nc", "a\nb\nc")).toEqual(["s:a", "a:b", "s:c"]);
    expect(summary("a\nb\nc", "a\nc")).toEqual(["s:a", "d:b", "s:c"]);
  });

  it("handles completely different and empty input", () => {
    expect(summary("a", "b")).toEqual(["d:a", "a:b"]);
    expect(summary("", "")).toEqual(["s:"]);
  });
});
