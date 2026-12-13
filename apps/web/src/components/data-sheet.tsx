"use client";

// A Google Sheets–style table (the Members roster, the Statistics tabs): every header has
// a ▾ menu with Edit column type (display format), Sort, Filter, Group by and Hide; a
// toolbar has search, active-view chips, Reset and Export CSV. The view is remembered per
// browser under `storageKey`. Logic lives in lib/sheet-view.ts.
// Cells work like a sheet too: click / shift-click / drag to select, arrows and Tab to
// move, ⌘/Ctrl C copies. With `edit`: double-click, Enter or just type to edit (Enter/Tab
// saves, Esc cancels), Delete clears, and ⌘/Ctrl X, V, Z, Y (or ⇧Z) cut, paste, undo and
// redo — pasting a block from Google Sheets fills the cells it lands on. Each change
// saves straight away.

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent as RClipboardEvent, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import Icon, { type IconName } from "@/components/icon";
import {
  applyView, cellText, distinctValues, EMPTY_VIEW, formatValue, sanitizeView, toCsv,
  type Condition, type Filter, type SheetColumn, type ViewState,
} from "@/lib/sheet-view";

export type CellStored = string | number | null;

/** How a sheet's cells are edited. Keys are column keys. */
export type SheetEdit<R> = {
  canEdit: (row: R, key: string) => boolean;
  /** Shown when someone tries to edit a cell they can't. */
  whyNot?: (row: R, key: string) => string;
  /** The stored value behind a cell, and a row with a new one (for showing saves straight away). */
  get: (row: R, key: string) => CellStored;
  set: (row: R, key: string, value: CellStored) => R;
  /** Typed / pasted text → the stored value, or why it can't be. */
  parse: (key: string, text: string) => { value: CellStored } | { error: string };
  /** A stored value as the text you'd type for it (what copy and edit start from). */
  raw: (key: string, value: CellStored) => string;
  save: (changes: { id: string; key: string; value: string }[]) => Promise<{ ok: true; errors: string[] } | { error: string }>;
};

export type DataSheetProps<R extends { id: string }> = {
  title: ReactNode;
  rows: R[];
  columns: SheetColumn<R>[];
  /** Where this browser remembers the view (sort / filters / hidden columns…). */
  storageKey: string;
  csvName: string;
  emptyText: string;
  edit?: SheetEdit<R>;
  /** Custom cell content; undefined = the formatted text. */
  render?: (row: R, col: SheetColumn<R>, text: string, view: ViewState) => { node: ReactNode; className?: string } | undefined;
  /** Something shown after a cell's content, computed from every row as shown (e.g. a payout). */
  decorate?: (rows: R[]) => (row: R, key: string) => ReactNode;
  /** A last cell per row (e.g. Remove), in a column with no header. */
  actions?: (row: R) => ReactNode;
  rowStyle?: (row: R) => { className?: string; style?: CSSProperties } | undefined;
  /** Extra controls in the toolbar, before search. */
  toolbar?: ReactNode;
};

const SORT_LABELS: Record<SheetColumn<unknown>["type"], [string, string]> = {
  text: ["Sort A → Z", "Sort Z → A"], choice: ["Sort A → Z", "Sort Z → A"],
  number: ["Sort 1 → 9", "Sort 9 → 1"], date: ["Sort oldest → newest", "Sort newest → oldest"],
};
const CONDITIONS: Record<SheetColumn<unknown>["type"], { cond: Condition; label: string; inputs: 0 | 1 | 2 }[]> = {
  text: [{ cond: "contains", label: "Text contains", inputs: 1 }, { cond: "eq", label: "Text is exactly", inputs: 1 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  choice: [{ cond: "eq", label: "Is", inputs: 1 }, { cond: "contains", label: "Contains", inputs: 1 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  number: [{ cond: "gt", label: "Greater than", inputs: 1 }, { cond: "lt", label: "Less than", inputs: 1 }, { cond: "eq", label: "Is equal to", inputs: 1 }, { cond: "between", label: "Is between", inputs: 2 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  date: [{ cond: "before", label: "Date is before", inputs: 1 }, { cond: "after", label: "Date is after", inputs: 1 }, { cond: "eq", label: "Date is", inputs: 1 }, { cond: "between", label: "Date is between", inputs: 2 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
};

// ---------- the remembered view (this browser) ----------
// Kept in memory too, so the table still works when storage is blocked (private mode).
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
function readView(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!;
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeView(key: string, v: ViewState) {
  const s = JSON.stringify(v);
  memory.set(key, s);
  try { localStorage.setItem(key, s); } catch { /* storage full or blocked */ }
  listeners.forEach((l) => l());
}

// ---------- the table ----------
type MenuState = { key: string; x: number; y: number; panel: "menu" | "filter"; sub?: "type" | "sort" } | null;
type Pos = { r: number; c: number };
/** One saved cell, as text, so undo / redo can put either side back. */
type Change = { id: string; key: string; before: string; after: string };
type Overlay = Record<string, Record<string, CellStored>>;
/** Clipboard text → rows of cells (Google Sheets copies tab-separated lines). */
const parseClip = (t: string) => t.replace(/\r?\n$/, "").split(/\r?\n/).map((l) => l.split("\t"));

export default function DataSheet<R extends { id: string }>({
  title, rows, columns: cols, storageKey, csvName, emptyText, edit: ed, render, decorate, actions, rowStyle, toolbar,
}: DataSheetProps<R>) {
  // The saved view, read like browse-grid's preferences: the server snapshot is "nothing
  // saved", so first paint matches the server and the saved view lands after hydration.
  const raw = useSyncExternalStore(subscribe, () => readView(storageKey), () => null);
  const view = useMemo<ViewState>(() => {
    try { return raw ? sanitizeView(JSON.parse(raw), cols) : EMPTY_VIEW; } catch { return EMPTY_VIEW; }
  }, [raw, cols]);
  const setView = (v: ViewState) => writeView(storageKey, v);
  const [menu, setMenu] = useState<MenuState>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);

  // Saved-but-not-yet-reloaded cell values, shown over the server's rows.
  const [overlay, setOverlay] = useState<Overlay>({});
  const live = useMemo(() => (ed ? rows.map((r) => (overlay[r.id] ? Object.entries(overlay[r.id]).reduce((x, [k, v]) => ed.set(x, k, v), r) : r)) : rows), [rows, overlay, ed]);
  const extra = useMemo(() => decorate?.(live), [decorate, live]);

  const visible = cols.filter((c) => !view.hidden.includes(c.key));
  const groups = useMemo(() => applyView(live, cols, view), [live, cols, view]);
  const shown = groups.reduce((n, g) => n + g.count, 0);
  const update = (patch: Partial<ViewState>) => setView({ ...view, ...patch });
  const col = (key: string) => cols.find((c) => c.key === key)!;
  const withoutKey = <T,>(o: Record<string, T>, k: string) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));

  const openMenu = (key: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setMenu((m) => (m?.key === key && m.panel === "menu" ? null : { key, x: Math.min(r.left, window.innerWidth - 270), y: r.bottom + 4, panel: "menu" }));
  };

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([toCsv(cols, live, view)], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: csvName });
    a.click(); URL.revokeObjectURL(url);
  };

  // ---------- cells: select, edit, clipboard, undo ----------
  const flat = groups.flatMap((g) => (view.group && view.collapsed.includes(g.key) ? [] : g.rows));
  const byId = useMemo(() => new Map(live.map((r) => [r.id, r])), [live]);
  const [sel, setSel] = useState<{ a: Pos; f: Pos } | null>(null);
  type Editing = Pos & { text: string; typed: boolean };
  const [editing, setEditState] = useState<Editing | null>(null);
  // Mirrors `editing` for handlers that run after a re-render was queued (Enter then blur).
  const editRef = useRef<Editing | null>(null);
  const setEdit = (v: Editing | null) => { editRef.current = v; setEditState(v); };
  const [status, setStatus] = useState<{ saving: number; msg?: string; bad?: boolean }>({ saving: 0 });
  const undoStack = useRef<Change[][]>([]);
  const redoStack = useRef<Change[][]>([]);
  const sink = useRef<HTMLTextAreaElement>(null);
  const dragging = useRef(false);
  const focusSink = () => sink.current?.focus({ preventScroll: true });
  useEffect(() => { const up = () => { dragging.current = false; }; document.addEventListener("mouseup", up); return () => document.removeEventListener("mouseup", up); }, []);
  useEffect(() => {
    if (sel) document.querySelector(`[data-sheet="${storageKey}"] [data-cell="${sel.f.r}:${sel.f.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sel, storageKey]);

  const rng = sel && { r0: Math.min(sel.a.r, sel.f.r), r1: Math.max(sel.a.r, sel.f.r), c0: Math.min(sel.a.c, sel.f.c), c1: Math.max(sel.a.c, sel.f.c) };
  const canEdit = (r: R | undefined, key: string) => !!r && !!ed && ed.canEdit(r, key);
  /** The text a cell copies / starts editing with: editable cells as typed, others as shown. */
  const rawOf = (r: R, key: string) => (canEdit(r, key) ? ed!.raw(key, ed!.get(r, key)) : cellText(col(key), r, view));

  /** Store typed / pasted / cleared text in cells. `record`: an undo step (undo and redo pass false). */
  const apply = (cells: { id: string; key: string; text: string }[], record = true): Change[] => {
    if (!ed) return [];
    const next: Overlay = { ...overlay };
    const list: Change[] = [];
    const errors: string[] = [];
    for (const { id, key, text } of cells) {
      const r = byId.get(id);
      if (!r || !canEdit(r, key)) continue;
      const p = ed.parse(key, text);
      if ("error" in p) { errors.push(p.error); continue; }
      const before = ed.raw(key, next[id] && key in next[id] ? next[id][key] : ed.get(r, key));
      const after = ed.raw(key, p.value);
      if (before === after) continue;
      next[id] = { ...next[id], [key]: p.value };
      list.push({ id, key, before, after });
    }
    if (errors.length) setStatus((st) => ({ ...st, msg: errors[0], bad: true }));
    if (!list.length) return list;
    setOverlay(next);
    if (record) { undoStack.current.push(list); redoStack.current = []; }
    setStatus((st) => ({ saving: st.saving + 1, msg: errors[0], bad: !!errors.length }));
    const revert = () => setOverlay((o) => {
      const out = { ...o };
      for (const c of list) {
        const p = ed.parse(c.key, c.before);
        if (!("error" in p)) out[c.id] = { ...out[c.id], [c.key]: p.value };
      }
      return out;
    });
    ed.save(list.map((c) => ({ id: c.id, key: c.key, value: c.after }))).then((res) => {
      if ("error" in res) revert();
      const msg = "error" in res ? res.error : res.errors[0];
      setStatus((st) => ({ saving: st.saving - 1, msg: msg ?? (st.bad ? st.msg : st.saving > 1 ? undefined : "All changes saved"), bad: !!msg || (st.bad && !!st.msg) }));
    }, () => { revert(); setStatus((st) => ({ saving: st.saving - 1, msg: "Couldn’t save — check your connection and try again.", bad: true })); });
    return list;
  };
  const undo = () => { const step = undoStack.current.pop(); if (step) { apply(step.map((c) => ({ id: c.id, key: c.key, text: c.before })), false); redoStack.current.push(step); } };
  const redo = () => { const step = redoStack.current.pop(); if (step) { apply(step.map((c) => ({ id: c.id, key: c.key, text: c.after })), false); undoStack.current.push(step); } };

  const cellsIn = (r: { r0: number; r1: number; c0: number; c1: number }) => {
    const out: { row: R; key: string }[][] = [];
    for (let i = r.r0; i <= r.r1; i++) { const row = flat[i]; if (row) out.push(visible.slice(r.c0, r.c1 + 1).map((c) => ({ row, key: c.key }))); }
    return out;
  };
  const clear = () => {
    if (!rng || !ed) return;
    const cells = cellsIn(rng).flat().filter((x) => canEdit(x.row, x.key));
    if (!cells.length) setStatus((st) => ({ ...st, msg: "Those cells can’t be edited here.", bad: true }));
    apply(cells.map((x) => ({ id: x.row.id, key: x.key, text: "" })));
  };
  const startEdit = (p: Pos, text?: string) => {
    const r = flat[p.r], key = visible[p.c]?.key;
    if (!r || !key || !ed) return;
    if (!canEdit(r, key)) {
      setStatus((st) => ({ ...st, msg: ed.whyNot?.(r, key) ?? "This cell can’t be edited.", bad: true }));
      return;
    }
    setSel({ a: p, f: p });
    setEdit({ ...p, text: text ?? rawOf(r, key), typed: text !== undefined });
  };
  /** Leave edit mode: save (unless cancelled), then move like Sheets. `refocus` false when
   * focus went somewhere else on the page (clicking the search box mustn't be undone). */
  const finish = (save: boolean, move?: Pos, refocus = true) => {
    const e = editRef.current;
    if (!e) return;
    setEdit(null);
    const r = flat[e.r], key = visible[e.c]?.key;
    if (save && r && key && canEdit(r, key)) apply([{ id: r.id, key, text: e.text }]);
    if (move) { const p = clamp({ r: e.r + move.r, c: e.c + move.c }); setSel({ a: p, f: p }); }
    if (refocus) focusSink();
  };
  const clamp = (p: Pos): Pos => ({ r: Math.max(0, Math.min(flat.length - 1, p.r)), c: Math.max(0, Math.min(visible.length - 1, p.c)) });

  const onSinkKey = (e: RKeyboardEvent) => {
    if (!sel) return;
    const k = e.key, mod = e.metaKey || e.ctrlKey;
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
    if (mod && k.toLowerCase() === "a") { e.preventDefault(); setSel({ a: { r: 0, c: 0 }, f: clamp({ r: flat.length - 1, c: visible.length - 1 }) }); return; }
    if (mod || e.altKey) return; // copy / cut / paste arrive as their own events
    const step: Record<string, Pos> = { ArrowUp: { r: -1, c: 0 }, ArrowDown: { r: 1, c: 0 }, ArrowLeft: { r: 0, c: -1 }, ArrowRight: { r: 0, c: 1 } };
    if (step[k]) {
      e.preventDefault();
      const f = clamp({ r: sel.f.r + step[k].r, c: sel.f.c + step[k].c });
      setSel(e.shiftKey ? { a: sel.a, f } : { a: f, f });
    } else if (k === "Tab") {
      e.preventDefault();
      const f = clamp({ r: sel.f.r, c: sel.f.c + (e.shiftKey ? -1 : 1) });
      setSel({ a: f, f });
    } else if (k === "Enter" || k === "F2") { e.preventDefault(); startEdit(sel.f); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); clear(); }
    else if (k === "Escape") setSel(null);
    else if (k.length === 1 && ed) { e.preventDefault(); startEdit(sel.f, k); }
  };
  const onCopy = (e: RClipboardEvent, cut = false) => {
    if (!rng) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", cellsIn(rng).map((row) => row.map((x) => rawOf(x.row, x.key).replace(/[\t\n]/g, " ")).join("\t")).join("\n"));
    if (cut) clear();
  };
  const onPaste = (e: RClipboardEvent) => {
    if (!sel || !rng || !ed) return;
    e.preventDefault();
    const grid = parseClip(e.clipboardData.getData("text/plain"));
    if (!grid.length) return;
    // One value into a bigger selection fills it (like Sheets); otherwise the block lands at the top-left.
    const single = grid.length === 1 && grid[0].length === 1;
    const area = single ? rng : clampArea({ r0: rng.r0, c0: rng.c0, r1: rng.r0 + grid.length - 1, c1: rng.c0 + Math.max(...grid.map((g) => g.length)) - 1 });
    const cells = cellsIn(area).flatMap((row, i) => row.map((x, j) => ({ ...x, text: single ? grid[0][0] : grid[i]?.[j] })))
      .filter((x): x is { row: R; key: string; text: string } => x.text !== undefined && canEdit(x.row, x.key));
    apply(cells.map((x) => ({ id: x.row.id, key: x.key, text: x.text })));
    setSel({ a: { r: area.r0, c: area.c0 }, f: { r: area.r1, c: area.c1 } });
  };
  const clampArea = (a: { r0: number; r1: number; c0: number; c1: number }) => ({ ...a, r1: Math.min(a.r1, flat.length - 1), c1: Math.min(a.c1, visible.length - 1) });

  const onCellDown = (e: RMouseEvent, p: Pos) => {
    if (e.button !== 0 || (e.target as Element).closest("button, select, input, a, form")) return;
    if (editing && editing.r === p.r && editing.c === p.c) return;
    e.preventDefault();
    if (editing) finish(true);
    setSel(e.shiftKey && sel ? { a: sel.a, f: p } : { a: p, f: p });
    dragging.current = true;
    focusSink();
  };

  const cell = (c: SheetColumn<R>, r: R, ri: number, ci: number) => {
    const text = cellText(c, r, view);
    const { node, className } = render?.(r, c, text, view) ?? { node: text || "—", className: c.type === "date" ? "whitespace-nowrap" : undefined };
    const after = extra?.(r, c.key);
    const selected = !!rng && ri >= rng.r0 && ri <= rng.r1 && ci >= rng.c0 && ci <= rng.c1;
    const current = sel?.f.r === ri && sel.f.c === ci;
    const isEditing = editing?.r === ri && editing.c === ci;
    return (
      <td key={c.key} data-cell={`${ri}:${ci}`}
        className={[className, "sheet-cell", selected && "cell-sel", current && "cell-cur", isEditing && "relative"].filter(Boolean).join(" ")}
        onMouseDown={(e) => onCellDown(e, { r: ri, c: ci })}
        onMouseEnter={() => { if (dragging.current && sel) setSel({ a: sel.a, f: { r: ri, c: ci } }); }}
        onDoubleClick={() => startEdit({ r: ri, c: ci })}>
        {node}{after}
        {isEditing && (
          <input autoFocus value={editing.text} aria-label={`Edit ${c.label}`} className="cell-edit" style={{ width: `max(100%, ${editing.text.length + 3}ch)` }}
            onChange={(e) => setEdit({ ...editing, text: e.target.value })}
            onBlur={() => finish(true, undefined, false)}
            onKeyDown={(e) => {
              const k = e.key;
              if (k === "Enter") { e.preventDefault(); finish(true, { r: e.shiftKey ? -1 : 1, c: 0 }); }
              else if (k === "Tab") { e.preventDefault(); finish(true, { r: 0, c: e.shiftKey ? -1 : 1 }); }
              else if (k === "Escape") { e.preventDefault(); finish(false, { r: 0, c: 0 }); }
              // Started by typing: the arrows save and move, like Sheets. Started by
              // double-click / Enter they move the caret.
              else if (editing.typed && k.startsWith("Arrow")) {
                e.preventDefault();
                finish(true, { ArrowUp: { r: -1, c: 0 }, ArrowDown: { r: 1, c: 0 }, ArrowLeft: { r: 0, c: -1 }, ArrowRight: { r: 0, c: 1 } }[k]);
              }
            }} />
        )}
      </td>
    );
  };

  const chips: { label: string; clear: () => void }[] = [
    ...(view.sort ? [{ label: `${SORT_LABELS[col(view.sort.key).type][view.sort.dir === "asc" ? 0 : 1].replace("Sort ", `Sort ${col(view.sort.key).label}: `)}`, clear: () => update({ sort: undefined }) }] : []),
    ...Object.keys(view.filters).map((k) => ({ label: `Filter: ${col(k).label}`, clear: () => update({ filters: withoutKey(view.filters, k) }) })),
    ...(view.group ? [{ label: `Grouped by ${col(view.group).label}`, clear: () => update({ group: undefined, collapsed: [] }) }] : []),
  ];
  const isDefault = JSON.stringify(view) === JSON.stringify(EMPTY_VIEW);
  const width = visible.length + (actions ? 1 : 0);
  let n = 0; // visible row number, across groups

  return (
    <div className="sheet-wrap" data-sheet={storageKey}>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs" style={{ borderColor: "var(--g-grey-300)", background: "var(--g-green-soft)", color: "var(--g-green)" }}>
        <span className="font-medium"><Icon name="table" /> {title}</span>
        <span style={{ color: "var(--g-grey-600)" }}>· {shown === rows.length ? `${rows.length} rows` : `${shown} of ${rows.length} rows`}{ed ? " · double-click a cell to edit" : ""} · ▾ on a header for sort / filter / group</span>
        {(status.saving > 0 || status.msg) && (
          <span role="status" style={{ color: status.bad ? "var(--g-red)" : "var(--g-grey-600)" }}>
            {status.saving > 0 ? "Saving…" : ""}{status.saving > 0 && status.msg ? " · " : ""}{status.msg}
            {status.msg && <button type="button" className="ml-1" onClick={() => setStatus((st) => ({ ...st, msg: undefined, bad: false }))} aria-label="Dismiss"><Icon name="x" /></button>}
          </span>
        )}
        <span className="flex-1" />
        {toolbar}
        <label className="flex items-center gap-1 rounded border bg-white px-2 py-0.5" style={{ borderColor: "var(--g-grey-300)", color: "var(--g-grey-600)" }}>
          <Icon name="search" />
          <input value={view.search} onChange={(e) => update({ search: e.target.value })} placeholder="Search" aria-label="Search the sheet" className="w-36 bg-transparent text-xs outline-none" style={{ color: "var(--g-grey-900)" }} />
          {view.search && <button type="button" onClick={() => update({ search: "" })} aria-label="Clear search"><Icon name="x" /></button>}
        </label>
        <button type="button" onClick={exportCsv} className="btn-text py-0.5 text-xs"><Icon name="download" /> Export CSV</button>
        {!isDefault && <button type="button" onClick={() => setView(EMPTY_VIEW)} className="btn-text py-0.5 text-xs"><Icon name="reset" /> Reset view</button>}
      </div>
      {(chips.length > 0 || view.hidden.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5 text-xs" style={{ borderColor: "var(--g-grey-300)" }}>
          {chips.map((c) => (
            <span key={c.label} className="chip chip-active !py-0.5 gap-1">{c.label}<button type="button" onClick={c.clear} aria-label={`Clear ${c.label}`}><Icon name="x" /></button></span>
          ))}
          {view.hidden.length > 0 && (
            <span className="relative">
              <button type="button" onClick={() => setHiddenOpen((o) => !o)} className="chip !py-0.5 gap-1"><Icon name="eyeSlash" /> {view.hidden.length} hidden <Icon name="caret" /></button>
              {hiddenOpen && (
                <div className="sheet-menu absolute left-0 top-full z-30 mt-1" role="menu">
                  {view.hidden.map((k) => <button key={k} type="button" role="menuitem" className="sheet-menu-item" onClick={() => { update({ hidden: view.hidden.filter((x) => x !== k) }); if (view.hidden.length === 1) setHiddenOpen(false); }}><Icon name="eye" /> Show {col(k).label}</button>)}
                  <button type="button" role="menuitem" className="sheet-menu-item" onClick={() => { update({ hidden: [] }); setHiddenOpen(false); }}><Icon name="eye" /> Show all</button>
                </div>
              )}
            </span>
          )}
        </div>
      )}

      {/* Where the keyboard goes while a cell is selected: arrows, typing, and real
          copy / cut / paste events (which only fire reliably on an editable element). */}
      <textarea ref={sink} aria-label={`Sheet cells — arrows move${ed ? ", Enter edits, Ctrl/⌘ C X V Z copy, cut, paste, undo" : ", Ctrl/⌘ C copies"}`} readOnly={false} value="" onChange={() => {}}
        onKeyDown={onSinkKey} onCopy={(e) => onCopy(e)} onCut={(e) => onCopy(e, !!ed)} onPaste={onPaste}
        className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0" tabIndex={-1} />
      <table className="gsheet">
        <thead>
          <tr><th className="gutter" />{Array.from({ length: width }, (_, i) => <th key={i} className="gutter">{String.fromCharCode(65 + i)}</th>)}</tr>
          <tr className="labels">
            <th className="gutter w-8">#</th>
            {visible.map((c) => {
              const sorted = view.sort?.key === c.key ? view.sort.dir : null;
              return (
                <th key={c.key} className="sheet-th">
                  <span className="flex items-center gap-1">
                    {c.label}
                    {view.filters[c.key] && <span title="Filtered" style={{ color: "var(--g-green)" }}><Icon name="filter" /></span>}
                    {sorted && <span title={sorted === "asc" ? "Sorted ascending" : "Sorted descending"} style={{ color: "var(--g-green)" }}><Icon name={sorted === "asc" ? "up" : "down"} /></span>}
                    <button type="button" className="sheet-th-btn" aria-label={`${c.label} column menu`} aria-haspopup="menu" aria-expanded={menu?.key === c.key}
                      onClick={(e) => openMenu(c.key, e.currentTarget)}><Icon name="caret" /></button>
                  </span>
                </th>
              );
            })}
            {actions && <th />}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const collapsed = view.group ? view.collapsed.includes(g.key) : false;
            return (
              <Fragment key={`g:${g.key}`}>
              {view.group && (
                <tr className="sheet-group">
                  <td className="gutter" />
                  <td colSpan={width}>
                    <button type="button" onClick={() => update({ collapsed: collapsed ? view.collapsed.filter((k) => k !== g.key) : [...view.collapsed, g.key] })}
                      className="flex w-full flex-wrap items-center gap-x-3 text-left" aria-expanded={!collapsed}>
                      <span className="font-semibold"><Icon name={collapsed ? "caretRight" : "caret"} /> {col(view.group).label}: {g.label}</span>
                      <span>{g.count} {g.count === 1 ? "row" : "rows"}</span>
                      {g.stats.map((s) => {
                        const c = col(s.key);
                        return c.summary!.map((kind) => (
                          <span key={`${s.key}${kind}`} style={{ color: "var(--g-grey-600)" }}>
                            {c.label} {kind === "sum" ? "Σ" : "avg"} {formatValue(c, kind === "sum" ? Math.round(s.sum * 10) / 10 : Math.round(s.avg * 10) / 10, view)}
                          </span>
                        ));
                      })}
                    </button>
                  </td>
                </tr>
              )}
              {!collapsed && g.rows.map((r) => {
                const ri = n++;
                const rs = rowStyle?.(r);
                return (
                  <tr key={r.id} className={rs?.className} style={rs?.style}>
                    <td className="gutter">{n}</td>
                    {visible.map((c, ci) => cell(c, r, ri, ci))}
                    {actions?.(r)}
                  </tr>
                );
              })}
              </Fragment>
            );
          })}
          {shown === 0 && <tr><td className="gutter" /><td colSpan={width} className="p-3" style={{ color: "var(--g-grey-600)" }}>{rows.length ? "No rows match this view." : emptyText}</td></tr>}
        </tbody>
      </table>

      {menu && menu.panel === "menu" && (
        <ColumnMenu col={col(menu.key)} view={view} at={menu} onClose={() => setMenu(null)}
          onSub={(sub) => setMenu({ ...menu, sub })}
          onFormat={(f) => { update({ formats: { ...view.formats, [menu.key]: f } }); setMenu(null); }}
          onSort={(dir) => { update({ sort: { key: menu.key, dir } }); setMenu(null); }}
          onFilter={() => setMenu({ ...menu, panel: "filter", sub: undefined })}
          onGroup={() => { update(view.group === menu.key ? { group: undefined, collapsed: [] } : { group: menu.key, collapsed: [] }); setMenu(null); }}
          onHide={() => { update({ hidden: [...view.hidden, menu.key] }); setMenu(null); }} />
      )}
      {menu && menu.panel === "filter" && (
        <FilterPanel col={col(menu.key)} at={menu}
          values={distinctValues(col(menu.key), applyView(live, cols, { ...view, filters: withoutKey(view.filters, menu.key), group: undefined }).flatMap((g) => g.rows), view)}
          current={view.filters[menu.key]} view={view} onClose={() => setMenu(null)}
          onApply={(f) => { update({ filters: f ? { ...view.filters, [menu.key]: f } : withoutKey(view.filters, menu.key) }); setMenu(null); }} />
      )}
    </div>
  );
}

// ---------- popups ----------
/** Closes on a click outside or Escape; arrow keys move between items. */
function usePopup(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.(".sheet-th-btn")) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    // The page scrolling or resizing would leave a fixed popup behind; its own list scrolling is fine.
    const away = (e: Event) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) onClose(); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    window.addEventListener("resize", away); window.addEventListener("scroll", away, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("resize", away); window.removeEventListener("scroll", away, true); };
  }, [onClose]);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("[role=menuitem]:not([disabled]), input, select")?.focus(); }, []);
  const onKeyDown = (e: RKeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
  };
  return { ref, onKeyDown };
}

function Item({ icon, label, onClick, sub, checked, disabled, onHover }: { icon?: IconName; label: string; onClick: () => void; sub?: boolean; checked?: boolean; disabled?: boolean; onHover?: () => void }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} onMouseEnter={onHover} className="sheet-menu-item" aria-haspopup={sub ? "menu" : undefined}>
      <span className="w-5 text-center">{checked !== undefined ? (checked ? <Icon name="check" /> : null) : icon ? <Icon name={icon} /> : null}</span>
      <span className="flex-1">{label}</span>
      {sub && <Icon name="caretRight" />}
    </button>
  );
}

function ColumnMenu<R>({ col, view, at, onClose, onSub, onFormat, onSort, onFilter, onGroup, onHide }: {
  col: SheetColumn<R>; view: ViewState; at: NonNullable<MenuState>; onClose: () => void; onSub: (s?: "type" | "sort") => void;
  onFormat: (f: string) => void; onSort: (d: "asc" | "desc") => void; onFilter: () => void; onGroup: () => void; onHide: () => void;
}) {
  const { ref, onKeyDown } = usePopup(onClose);
  const fmt = view.formats[col.key] ?? col.formats?.[0]?.key;
  const [asc, desc] = SORT_LABELS[col.type];
  return (
    <div ref={ref} onKeyDown={onKeyDown} role="menu" aria-label={`${col.label} column`} className="sheet-menu fixed z-40" style={{ left: at.x, top: at.y }}>
      <Item icon="textType" label="Edit column type" sub disabled={!col.formats || col.formats.length < 2} onClick={() => onSub(at.sub === "type" ? undefined : "type")} onHover={() => onSub("type")} />
      {at.sub === "type" && col.formats && (
        <div className="sheet-submenu" role="menu" aria-label="Column type">
          {col.formats.map((f) => <Item key={f.key} label={f.label} checked={f.key === fmt} onClick={() => onFormat(f.key)} />)}
        </div>
      )}
      <Item icon="sortAz" label="Sort column" sub onClick={() => onSub(at.sub === "sort" ? undefined : "sort")} onHover={() => onSub("sort")} />
      {at.sub === "sort" && (
        <div className="sheet-submenu" role="menu" aria-label="Sort">
          <Item icon="sortAz" label={asc} onClick={() => onSort("asc")} />
          <Item icon="sortZa" label={desc} onClick={() => onSort("desc")} />
        </div>
      )}
      <Item icon="filter" label={view.filters[col.key] ? "Edit filter" : "Filter column"} onClick={onFilter} onHover={() => onSub(undefined)} />
      <Item icon="group" label={view.group === col.key ? "Ungroup" : "Group by column"} onClick={onGroup} onHover={() => onSub(undefined)} />
      <Item icon="eyeSlash" label="Hide column" onClick={onHide} onHover={() => onSub(undefined)} />
    </div>
  );
}

function FilterPanel<R>({ col, at, values, current, view, onClose, onApply }: {
  col: SheetColumn<R>; at: NonNullable<MenuState>; values: (string | null)[]; current?: Filter; view: ViewState;
  onClose: () => void; onApply: (f: Filter | null) => void;
}) {
  const { ref, onKeyDown } = usePopup(onClose);
  const conds = CONDITIONS[col.type];
  const [mode, setMode] = useState<"values" | "cond">(current && "cond" in current ? "cond" : "values");
  const [checked, setChecked] = useState<Set<string | null>>(new Set(current && "values" in current ? current.values : values));
  const [q, setQ] = useState("");
  const [cond, setCond] = useState<Condition>(current && "cond" in current ? current.cond : conds[0].cond);
  const [a, setA] = useState(current && "cond" in current ? current.a ?? "" : "");
  const [b, setB] = useState(current && "cond" in current ? current.b ?? "" : "");
  const inputs = conds.find((c) => c.cond === cond)?.inputs ?? 0;
  const inputType = col.type === "number" ? "number" : col.type === "date" ? "date" : "text";
  const shownValues = values.filter((v) => !q || (v ?? "(Blanks)").toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: string | null) => setChecked((s) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; });
  const apply = () => {
    if (mode === "values") onApply(values.every((v) => checked.has(v)) ? null : { values: [...checked] }); // everything checked = no filter
    else onApply({ cond, ...(inputs >= 1 ? { a } : {}), ...(inputs === 2 ? { b } : {}) });
  };
  return (
    <div ref={ref} onKeyDown={onKeyDown} role="dialog" aria-label={`Filter ${col.label}`} className="sheet-menu fixed z-40 w-64 space-y-2 p-3 text-xs" style={{ left: at.x, top: at.y }}>
      <div className="font-medium text-sm">Filter: {col.label}</div>
      <div className="flex gap-1">
        <button type="button" onClick={() => setMode("values")} className={`chip !py-0.5 ${mode === "values" ? "chip-active" : ""}`}>By values</button>
        <button type="button" onClick={() => setMode("cond")} className={`chip !py-0.5 ${mode === "cond" ? "chip-active" : ""}`}>By condition</button>
      </div>
      {mode === "values" ? (
        <>
          <div className="flex gap-3">
            <button type="button" className="underline" style={{ color: "var(--g-blue)" }} onClick={() => setChecked(new Set(values))}>Select all</button>
            <button type="button" className="underline" style={{ color: "var(--g-blue)" }} onClick={() => setChecked(new Set())}>Clear</button>
            <span className="flex-1 text-right" style={{ color: "var(--g-grey-600)" }}>{checked.size} of {values.length}</span>
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search values" className="input py-1 text-xs" />
          <div className="max-h-48 space-y-0.5 overflow-y-auto">
            {shownValues.map((v) => (
              <label key={v ?? "\u0000"} className="flex items-center gap-2"><input type="checkbox" checked={checked.has(v)} onChange={() => toggle(v)} /> {v ?? <i>(Blanks)</i>}</label>
            ))}
            {!shownValues.length && <p style={{ color: "var(--g-grey-600)" }}>No values.</p>}
          </div>
        </>
      ) : (
        <>
          <select value={cond} onChange={(e) => setCond(e.target.value as Condition)} className="input py-1 text-xs" aria-label="Condition">
            {conds.map((c) => <option key={c.cond} value={c.cond}>{c.label}</option>)}
          </select>
          {inputs >= 1 && <input value={a} onChange={(e) => setA(e.target.value)} type={inputType} step="any" placeholder="Value" className="input py-1 text-xs" aria-label="Value" />}
          {inputs === 2 && <input value={b} onChange={(e) => setB(e.target.value)} type={inputType} step="any" placeholder="and" className="input py-1 text-xs" aria-label="Second value" />}
          {col.type === "number" && view.formats[col.key] === "kg" && <p style={{ color: "var(--g-grey-600)" }}>Numbers are compared in pounds (the stored value).</p>}
        </>
      )}
      <div className="flex justify-end gap-2 pt-1">
        {current && <button type="button" onClick={() => onApply(null)} className="btn-text py-0.5 text-xs">Remove filter</button>}
        <button type="button" onClick={onClose} className="btn-text py-0.5 text-xs">Cancel</button>
        <button type="button" onClick={apply} className="btn-primary py-0.5 text-xs">OK</button>
      </div>
    </div>
  );
}

