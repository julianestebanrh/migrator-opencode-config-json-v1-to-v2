import { configDiff, diffRowMarker, reviewValueDiff, type DiffView, type PreviewRow } from "./property-diff";
import { platform } from "./platform";
import { Latest } from "./latest";
import type { MigrationResult, ValueSource } from "../core/types";
import type { OpenResult } from "../shared/ipc";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const source = $<HTMLTextAreaElement>("source");
const status = $("status");
const btnCopy = $<HTMLButtonElement>("btn-copy");
const btnSave = $<HTMLButtonElement>("btn-save");
const btnGlobal = $<HTMLButtonElement>("btn-global");
const optExternal = $<HTMLInputElement>("opt-external");
const optTodo = $<HTMLInputElement>("opt-todo");
const badge = $("badge-review");

const views = { review: $("view-review"), result: $("view-result"), diff: $("view-diff") };
const tabs = { review: $("tab-review"), result: $("tab-result"), diff: $("tab-diff") };
type ViewName = keyof typeof views;

let sourcePath: string | undefined;
let current: MigrationResult | null = null;
let reviewedText = "";
let saving = false;
const latest = new Latest();
const choices = new Map<string, ValueSource>();
type ChoiceFocus = { id: string; value: ValueSource };

/* ---------- tiny DOM helpers ---------- */

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string } = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const c of children) node.append(c);
  return node;
}

/**
 * Renders migration messages: `a → b` pairs become old/new key chips, other
 * backtick spans become inline code. Everything goes through text nodes (no innerHTML).
 */
const TOKEN = "`[^`]+`|[A-Za-z0-9_.#/*:+\\-]+";
const ARROW = new RegExp(`(${TOKEN})\\s→\\s(${TOKEN})`, "g");
const CODE = /`([^`]+)`/g;
const strip = (s: string) => (s.startsWith("`") ? s.slice(1, -1) : s);

function codeSpans(text: string, into: DocumentFragment) {
  let last = 0;
  for (const m of text.matchAll(CODE)) {
    into.append(text.slice(last, m.index));
    into.append(el("code", { class: "inline", text: m[1] }));
    last = (m.index ?? 0) + m[0].length;
  }
  into.append(text.slice(last));
}

function inline(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(ARROW)) {
    codeSpans(text.slice(last, m.index), frag);
    frag.append(
      el("span", { class: "chip old", text: strip(m[1]!) }),
      el("span", { class: "arrow", text: "→" }),
      el("span", { class: "chip new", text: strip(m[2]!) }),
    );
    last = (m.index ?? 0) + m[0].length;
  }
  codeSpans(text.slice(last), frag);
  return frag;
}

/* ---------- views ---------- */

function setView(name: ViewName) {
  for (const key of Object.keys(views) as ViewName[]) {
    const active = key === name;
    views[key].hidden = !active;
    tabs[key].setAttribute("aria-selected", String(active));
    tabs[key].tabIndex = active ? 0 : -1;
  }
}

function state(kind: "empty" | "ok" | "error", title: string, body?: string, detail?: string) {
  const box = el("div", { class: `state ${kind}` }, el("strong", { text: title }));
  if (body) box.append(el("span", { text: body }));
  if (detail) box.append(el("span", { class: "detail", text: detail }));
  return box;
}

function propertyPath(path: readonly (string | number)[]) {
  return path.map(key => typeof key === "number" ? `[${key}]` : /^[\w-]+$/.test(key) ? key : JSON.stringify(key)).join(" › ");
}

function diffRows(rows: PreviewRow[], view: DiffView = "json") {
  const box = el("div", { class: view === "json" ? "diff" : view === "review" ? "diff multiline-diff review-diff" : "diff multiline-diff" });
  for (const row of rows) {
    if (row.type === "fold") {
      box.append(el("div", { class: "dl fold", text: `${row.count} unchanged line${row.count === 1 ? "" : "s"}` }));
    } else {
      box.append(el("div", { class: `dl ${row.type}` },
        el("span", { text: diffRowMarker(row.type, view) }), el("span", { text: row.text })));
    }
  }
  return box;
}

function renderReview(res: MigrationResult | null, focus?: ChoiceFocus) {
  const v = views.review;
  const scroll = v.scrollTop;
  v.replaceChildren();
  badge.hidden = true;

  if (!res) {
    v.append(state("empty", "Nothing to migrate yet", "Paste a V1 config, open a file, or drop one on this window."));
    return;
  }
  if (!res.ok) {
    const first = res.errors[0]!;
    v.append(
      state("error", "This is not valid JSON", "Fix the syntax in the left pane and the result updates automatically.", `Line ${first.line}, column ${first.column}: ${first.message}`),
    );
    return;
  }

  const warnings = res.notices.filter((n) => n.severity === "warn");
  const notes = res.notices.filter((n) => n.severity === "info");
  if (warnings.length) {
    badge.hidden = false;
    badge.textContent = String(warnings.length);
  }

  if (res.alreadyCompatible) {
    v.append(state("ok", "Nothing to change", "This file already works in V2. V1 syntax that V2 still understands is left as it is."));
  } else {
    const n = res.changes.length;
    v.append(
      el(
        "p",
        { class: "summary" },
        `${n} change${n === 1 ? "" : "s"} applied`,
        el("span", { text: warnings.length ? ` · ${warnings.length} need${warnings.length === 1 ? "s" : ""} attention` : "" }),
      ),
    );
  }

  let focusTarget: HTMLInputElement | undefined;
  if (res.conflicts.length) {
    const list = el("div", { class: "conflict-list" });
    for (const conflict of res.conflicts) {
      const path = propertyPath(conflict.path);
      const field = el("fieldset", { class: "conflict" }, el("legend", { text: path }));
      const options = el("div", { class: "conflict-options" });
      const rows = reviewValueDiff(conflict.v2, conflict.v1);
      for (const value of ["v2", "v1"] as const) {
        const isV2 = value === "v2";
        const title = isV2 ? "Keep V2 value" : "Use V1 value";
        const radio = el("input");
        radio.type = "radio";
        radio.name = `conflict-${conflict.id}`;
        radio.setAttribute("aria-label", isV2 ? `${title} (default)` : title);
        radio.checked = conflict.selected === value;
        if (focus?.id === conflict.id && focus.value === value) focusTarget = radio;
        radio.addEventListener("change", () => {
          if (!radio.checked || source.value !== reviewedText) return;
          if (value === "v1") choices.set(conflict.id, value);
          else choices.delete(conflict.id);
          refresh({ id: conflict.id, value });
        });
        const selected = el("span", { class: "choice-state", text: "Selected" });
        selected.setAttribute("aria-hidden", "true");
        const choice = el("label", { class: "conflict-option" },
          el("span", { class: "conflict-label" }, radio, el("strong", { text: title }),
            ...(isV2 ? [el("span", { class: "choice-default", text: "Default" })] : []), selected),
          ...(rows ? [] : [el("pre", { text: JSON.stringify(conflict[value], null, 2) })]),
        );
        options.append(choice);
      }
      field.append(options);
      if (rows) {
        const fullValues = el("details", { class: "full-values" }, el("summary", { text: "Show full values" }));
        for (const value of ["v2", "v1"] as const) {
          fullValues.append(el("div", { class: "full-value" },
            el("strong", { text: value.toUpperCase() }),
            el("pre", { text: String(conflict[value]) })));
        }
        field.append(el("p", { class: "diff-caption", text: "Changes from V2 to V1" }), diffRows(rows, "review"), fullValues);
      }
      list.append(field);
    }
    v.append(el("section", { class: "group conflicts" }, el("h3", { text: "Choose which values to keep" }),
      el("p", { text: "Choose a value for each V2 property below. V2 is selected by default. Check Diff before saving." }), list));
  }

  const group = (title: string, items: Array<{ path: string; message: string }>, kind: "warn" | "info") => {
    if (!items.length) return;
    const list = el("ul", { class: "items" });
    for (const it of items) {
      list.append(
        el("li", { class: `item ${kind}` }, ...(it.path ? [el("code", { class: "where", text: it.path })] : []), el("p", {}, inline(it.message))),
      );
    }
    v.append(el("section", { class: "group" }, el("h3", { text: title }), list));
  };

  group("Needs attention", warnings, "warn");
  if (!res.alreadyCompatible) group("Changes", res.changes, "info");
  group("Good to know", notes, "info");
  if (focusTarget) {
    v.scrollTop = scroll;
    focusTarget.focus({ preventScroll: true });
  }
}

function renderResult(res: MigrationResult | null) {
  const v = views.result;
  v.replaceChildren();
  if (!res || !res.ok) {
    v.append(state("empty", "No result yet"));
    return;
  }
  v.append(el("pre", { class: "code", text: res.output }));
}

function renderDiff(res: MigrationResult | null) {
  const v = views.diff;
  v.replaceChildren();
  if (!res || !res.ok) {
    v.append(state("empty", "No diff yet"));
    return;
  }
  if (res.alreadyCompatible) {
    v.append(state("ok", "No differences"));
    return;
  }

  const { properties, jsonRows } = configDiff(res.baseline, res.output);
  for (const { path, rows } of properties) {
    v.append(el("section", { class: "property-diff" },
      el("h3", { text: propertyPath(path) }), diffRows(rows, "property")));
  }
  if (!properties.length || jsonRows.some(row => row.type === "add" || row.type === "del")) {
    if (properties.length) v.append(el("h3", { class: "diff-caption", text: "Other JSON changes" }));
    v.append(diffRows(jsonRows));
  }
}

function setStatus(parts: Array<Node | string>, error = false) {
  status.className = `status${error ? " error" : ""}`;
  status.replaceChildren(...parts);
}

/* ---------- migration ---------- */

async function refresh(focus?: ChoiceFocus) {
  window.clearTimeout(timer);
  const text = source.value;
  const revision = latest.begin();
  $("result-views").setAttribute("aria-busy", String(!!text.trim()));
  current = null;
  btnCopy.disabled = true;
  btnSave.disabled = true;
  if (!text.trim()) {
    source.classList.remove("invalid");
  } else {
    try {
      const result = await platform.migrate(text, {
        keepExternalDirectoryAsk: optExternal.checked, keepTodos: optTodo.checked,
      }, new Map(choices));
      if (!latest.isCurrent(revision)) return;
      current = result;
      source.classList.toggle("invalid", !result.ok);
    } catch (error) {
      if (!latest.isCurrent(revision)) return;
      $("result-views").setAttribute("aria-busy", "false");
      renderReview(null);
      renderResult(null);
      renderDiff(null);
      setStatus([`Migration failed: ${String(error)}`], true);
      return;
    }
  }
  $("result-views").setAttribute("aria-busy", "false");
  reviewedText = text;
  renderReview(current, focus);
  renderResult(current);
  renderDiff(current);

  const ready = !!current && current.ok && !current.alreadyCompatible;
  btnCopy.disabled = !ready;
  btnSave.disabled = !ready || saving;

  if (current?.ok && !current.alreadyCompatible) {
    setStatus(["Ready. Saving suggests ", el("code", { text: "<name>.v2.json(c)" }), " next to the original and never overwrites without a backup."]);
  } else if (!current) {
    setStatus([]);
  } else if (!current.ok) {
    setStatus(["The input could not be parsed."], true);
  } else {
    setStatus(["Nothing to save: the file needs no changes."]);
  }
}

let timer: number | undefined;
const schedule = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(refresh, 120);
};

/* ---------- file loading ---------- */

function load(text: string, path?: string, name?: string) {
  latest.invalidate();
  choices.clear();
  source.value = text;
  sourcePath = path;
  refresh();
  if (name) setStatus(["Loaded ", el("b", { text: name }), "."]);
}

const loads = new Latest();
function acceptLoaded(res: OpenResult) {
  if (!res.ok) return setStatus([res.error], true);
  if ("canceled" in res) return;
  load(res.file.text, res.file.path, res.file.name);
}

async function loadFromResult(p: Promise<OpenResult>) {
  const revision = loads.begin();
  try {
    const res = await p;
    if (loads.isCurrent(revision)) acceptLoaded(res);
  } catch (error) {
    if (loads.isCurrent(revision)) setStatus([String(error)], true);
  }
}

$("btn-open").addEventListener("click", () => void loadFromResult(platform.openFile()));

btnGlobal.addEventListener("click", () => void loadFromResult(platform.openGlobal()));

void platform.hasGlobal().then((found) => { btnGlobal.hidden = !found; }).catch(() => {});
platform.onDrop((result) => { loads.invalidate(); acceptLoaded(result); });

/* ---------- drag and drop ---------- */

let dragDepth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  document.body.classList.add("dragging");
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove("dragging");
});
window.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  const pending = platform.readDrop(file);
  if (pending) void loadFromResult(pending);
});

/* ---------- actions ---------- */

btnCopy.addEventListener("click", async () => {
  if (!current?.ok) return;
  const revision = latest.begin();
  try {
    await platform.copy(current.output);
    if (latest.isCurrent(revision)) setStatus(["Copied the V2 config to the clipboard."]);
  } catch (error) {
    if (latest.isCurrent(revision)) setStatus([`Copy failed: ${String(error)}`], true);
  }
});

btnSave.addEventListener("click", async () => {
  if (!current?.ok || saving) return;
  const revision = latest.begin();
  saving = true;
  btnSave.disabled = true;
  let res;
  try { res = await platform.saveFile({ content: current.output, sourcePath }); }
  catch (error) {
    if (latest.isCurrent(revision)) setStatus([String(error)], true);
    return;
  } finally {
    saving = false;
    btnSave.disabled = !current?.ok || current.alreadyCompatible;
  }
  if (!latest.isCurrent(revision)) return;
  if (!res.ok) return setStatus([res.error], true);
  if ("canceled" in res) return;
  const parts: Array<Node | string> = ["Saved ", el("code", { text: res.path })];
  if (res.backupPath) parts.push(". The previous file was kept as ", el("code", { text: res.backupPath }));
  setStatus([...parts, "."]);
});

/* ---------- tabs and options ---------- */

(Object.keys(tabs) as ViewName[]).forEach((name, i, all) => {
  tabs[name].addEventListener("click", () => setView(name));
  tabs[name].addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = all[(i + step + all.length) % all.length]!;
    setView(next);
    tabs[next].focus();
  });
});

source.addEventListener("input", () => {
  latest.invalidate();
  $("result-views").setAttribute("aria-busy", "true");
  loads.invalidate();
  current = null;
  choices.clear();
  btnCopy.disabled = true;
  btnSave.disabled = true;
  schedule();
});
optExternal.addEventListener("change", () => refresh());
optTodo.addEventListener("change", () => refresh());

refresh();
