export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
}

/** Above this many table cells the exact LCS is skipped in favour of a block replace. */
const MAX_CELLS = 4_000_000;

/**
 * Line diff with common prefix/suffix trimming followed by an LCS over the
 * (usually small) differing middle. Config files are small, so this is plenty.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ type: "same", text: a[i]! });

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  if (n * m > MAX_CELLS) {
    for (const t of midA) out.push({ type: "del", text: t });
    for (const t of midB) out.push({ type: "add", text: t });
  } else if (n + m > 0) {
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * w + j + 1]! + 1
            : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        out.push({ type: "same", text: midA[i]! });
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) {
        out.push({ type: "del", text: midA[i++]! });
      } else {
        out.push({ type: "add", text: midB[j++]! });
      }
    }
    while (i < n) out.push({ type: "del", text: midA[i++]! });
    while (j < m) out.push({ type: "add", text: midB[j++]! });
  }

  for (let i = endA; i < a.length; i++) out.push({ type: "same", text: a[i]! });
  return out;
}
