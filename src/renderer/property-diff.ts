import { visit, type JSONPath } from "jsonc-parser";
import { diffLines, type DiffLine } from "../core/diff";

export type PreviewRow = DiffLine | { type: "fold"; count: number };
export type DiffView = "json" | "property" | "review";
const CONTEXT = 2;

export function diffRowMarker(type: DiffLine["type"], view: DiffView) {
  if (type === "same") return "";
  if (view === "review") return type === "add" ? "+ V1" : "− V2";
  return type === "add" ? "+" : "−";
}

function contextRows(lines: DiffLine[]): PreviewRow[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.type === "same") return;
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(lines.length - 1, i + CONTEXT); j++) keep[j] = true;
  });

  const rows: PreviewRow[] = [];
  let hidden = 0;
  for (const [i, line] of lines.entries()) {
    if (!keep[i]) {
      hidden++;
      continue;
    }
    if (hidden) rows.push({ type: "fold", count: hidden });
    hidden = 0;
    rows.push(line);
  }
  if (hidden) rows.push({ type: "fold", count: hidden });
  return rows;
}

function multilineDiff(before: unknown, after: unknown) {
  if (typeof before !== "string" || typeof after !== "string" || before === after) return;
  if (!before.includes("\n") && !after.includes("\n")) return;
  return contextRows(diffLines(before, after));
}

export function reviewValueDiff(v2: unknown, v1: unknown): PreviewRow[] | undefined {
  return multilineDiff(v2, v1);
}

type StringSpan = { path: JSONPath; offset: number; length: number; value: string };

function stringSpans(text: string) {
  const spans = new Map<string, StringSpan>();
  visit(text, { onLiteralValue(value, offset, length, _line, _column, pathSupplier) {
    if (typeof value !== "string") return;
    const path = pathSupplier();
    spans.set(JSON.stringify(path), { path, offset, length, value });
  } });
  return spans;
}

function previewJson(text: string, spans: Set<StringSpan>): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const { offset, length } of [...spans].sort((a, b) => a.offset - b.offset)) {
    parts.push(text.slice(cursor, offset), '"[multiline text]"');
    cursor = offset + length;
  }
  return parts.length ? parts.join("") + text.slice(cursor) : text;
}

export function configDiff(baseline: string, output: string) {
  const properties: { path: JSONPath; rows: PreviewRow[] }[] = [];
  const before = stringSpans(baseline);
  const after = stringSpans(output);
  const multilineSpans = (spans: Map<string, StringSpan>) =>
    new Set([...spans.values()].filter(span => span.value.includes("\n")));
  const beforeSpans = multilineSpans(before);
  const afterSpans = multilineSpans(after);
  for (const [key, previous] of before) {
    const next = after.get(key);
    if (!next) continue;
    const rows = multilineDiff(previous.value, next.value);
    if (!rows) continue;
    properties.push({ path: previous.path, rows });
    beforeSpans.add(previous);
    afterSpans.add(next);
  }
  // Summarize multiline values even when a legacy property only appears on one side.
  const jsonRows = contextRows(diffLines(previewJson(baseline, beforeSpans), previewJson(output, afterSpans)));
  return { properties, jsonRows };
}
