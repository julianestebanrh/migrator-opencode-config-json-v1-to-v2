import { describe, expect, it } from "vitest";
import { Latest } from "./latest";

describe("latest preview", () => {
  it("rejects stale responses after a new edit or cancellation", () => {
    const latest = new Latest();
    const first = latest.begin();
    const second = latest.begin();
    expect(latest.isCurrent(first)).toBe(false);
    expect(latest.isCurrent(second)).toBe(true);
    latest.invalidate();
    expect(latest.isCurrent(second)).toBe(false);
  });
});
