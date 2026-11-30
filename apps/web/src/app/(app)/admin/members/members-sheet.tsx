"use client";

// The Members roster as a Google Sheets–style table: every header has a ▾ menu with
// Edit column type (display format), Sort, Filter, Group by and Hide; a toolbar has
// search, active-view chips, Reset and Export CSV. The view is remembered per admin in
// this browser. Logic lives in lib/sheet-view.ts.
// Cells work like a sheet too: click / shift-click / drag to select, arrows and Tab to
// move, double-click, Enter or just type to edit (Enter/Tab saves, Esc cancels), Delete
// clears, and ⌘/Ctrl C, X, V, Z, Y (or ⇧Z) copy, cut, paste, undo and redo — pasting a
// block from Google Sheets fills the cells it lands on. Each change saves straight away.

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent as RClipboardEvent, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import Icon, { type IconName } from "@/components/icon";
import ConfirmForm from "@/components/confirm-form";
import { fmtBirthday } from "@/lib/birthday";
import type { Profile } from "@/lib/database.types";
import {
  applyView, cellText, distinctValues, EMPTY_VIEW, formatValue, sanitizeView, toCsv,
  type CellValue, type Condition, type Filter, type SheetColumn, type ViewState,
} from "@/lib/sheet-view";
import { removeMember, removePending, setMemberRole, updateMemberCells } from "../actions";
import { EDITABLE, isEditKey, parseCell, rawCell, type CellStored, type EditField, type EditKey } from "@/lib/roster-cells";

export type RosterRow = {
  kind: "member" | "pending";
  id: string; // user id, or the pending email
  full_name: string; email: string; address: string | null; lat: number | null; lon: number | null;
  city: string | null; zipcode: string | null; car_passengers: number; gender: string | null;
  weight_lb: number | null; birthday: string | null; role: string; isSelf: boolean;
  profile: Profile | null;
};

// ---------- columns ----------
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const blank = (v: CellValue) => v === null || v === "";
/** Age today from a YYYY-MM-DD date, compared as calendar dates (no timezone shift). */
function ageOn(ymd: string, today = new Date()): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const ty = today.getFullYear(), tm = today.getMonth() + 1, td = today.getDate();
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
const decimals = (n: number) => ({ key: `d${n}`, label: `${n} decimals`, fmt: (v: CellValue) => (blank(v) ? "" : Number(v).toFixed(n)) });
const asText = { key: "text", label: "As entered", fmt: (v: CellValue) => (blank(v) ? "" : String(v)) };

export const ROSTER_COLUMNS: SheetColumn<RosterRow>[] = [
  { key: "name", label: "Name", type: "text", get: (r) => r.full_name || null },
  { key: "email", label: "Email", type: "text", get: (r) => r.email },
  { key: "address", label: "Address", type: "text", get: (r) => r.address },
  { key: "lat", label: "Latitude", type: "number", get: (r) => r.lat, formats: [asText, decimals(2), decimals(4), decimals(6)] },
  { key: "lon", label: "Longitude", type: "number", get: (r) => r.lon, formats: [asText, decimals(2), decimals(4), decimals(6)] },
  { key: "city", label: "City", type: "text", get: (r) => r.city },
  { key: "zipcode", label: "Zipcode", type: "text", get: (r) => r.zipcode },
  { key: "passengers", label: "Passengers", type: "number", get: (r) => r.car_passengers, summary: ["sum"],
    formats: [
      { key: "num", label: "Number", fmt: (v) => (blank(v) ? "" : String(v)) },
      { key: "seats", label: "Seats (“3 seats” / “No car”)", fmt: (v) => (blank(v) ? "" : Number(v) > 0 ? `${v} seat${Number(v) === 1 ? "" : "s"}` : "No car") },
    ] },
  { key: "gender", label: "Gender", type: "choice", get: (r) => r.gender, formats: [{ key: "cap", label: "Capitalized", fmt: (v) => (blank(v) ? "" : String(v)[0].toUpperCase() + String(v).slice(1)) }] },
  { key: "weight", label: "W(lb)", type: "number", get: (r) => r.weight_lb, summary: ["sum", "avg"],
    formats: [
      { key: "lb", label: "Pounds", fmt: (v) => (blank(v) ? "" : String(Math.round(Number(v) * 10) / 10)) },
      { key: "kg", label: "Kilograms", fmt: (v) => (blank(v) ? "" : `${(Number(v) * 0.45359237).toFixed(1)} kg`) },
    ] },
  { key: "birthday", label: "Birthday", type: "date", get: (r) => r.birthday,
    formats: [
      { key: "full", label: "May 17, 2003", fmt: (v) => (blank(v) ? "" : fmtBirthday(String(v))) },
      { key: "md", label: "May 17", fmt: (v) => { if (blank(v)) return ""; const [, m, d] = String(v).split("-").map(Number); return `${MONTHS[m - 1]} ${d}`; } },
      { key: "num", label: "5/17/2003", fmt: (v) => { if (blank(v)) return ""; const [y, m, d] = String(v).split("-").map(Number); return `${m}/${d}/${y}`; } },
      { key: "age", label: "Age", fmt: (v) => (blank(v) ? "" : String(ageOn(String(v)))) },
    ] },
  { key: "role", label: "Role", type: "choice", get: (r) => (r.kind === "pending" ? "pending sign-up" : r.role) },
];

const SORT_LABELS: Record<SheetColumn<RosterRow>["type"], [string, string]> = {
  text: ["Sort A → Z", "Sort Z → A"], choice: ["Sort A → Z", "Sort Z → A"],
  number: ["Sort 1 → 9", "Sort 9 → 1"], date: ["Sort oldest → newest", "Sort newest → oldest"],
};
const CONDITIONS: Record<SheetColumn<RosterRow>["type"], { cond: Condition; label: string; inputs: 0 | 1 | 2 }[]> = {
  text: [{ cond: "contains", label: "Text contains", inputs: 1 }, { cond: "eq", label: "Text is exactly", inputs: 1 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  choice: [{ cond: "eq", label: "Is", inputs: 1 }, { cond: "contains", label: "Contains", inputs: 1 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  number: [{ cond: "gt", label: "Greater than", inputs: 1 }, { cond: "lt", label: "Less than", inputs: 1 }, { cond: "eq", label: "Is equal to", inputs: 1 }, { cond: "between", label: "Is between", inputs: 2 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
  date: [{ cond: "before", label: "Date is before", inputs: 1 }, { cond: "after", label: "Date is after", inputs: 1 }, { cond: "eq", label: "Date is", inputs: 1 }, { cond: "between", label: "Date is between", inputs: 2 }, { cond: "empty", label: "Is empty", inputs: 0 }, { cond: "notEmpty", label: "Is not empty", inputs: 0 }],
};

// ---------- the remembered view (per admin, this browser) ----------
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
type Change = { userId: string; key: EditKey; before: string; after: string };
type Overlay = Record<string, Partial<Record<EditField, CellStored>>>;
const stored = (r: RosterRow, key: EditKey) => (r as unknown as Record<EditField, CellStored>)[EDITABLE[key]];
/** Clipboard text → rows of cells (Google Sheets copies tab-separated lines). */
const parseClip = (t: string) => t.replace(/\r?\n$/, "").split(/\r?\n/).map((l) => l.split("\t"));

export default function MembersSheet({ rows, orgId }: { rows: RosterRow[]; orgId: string }) {
  const storageKey = `members-view:${orgId}`;
  // The saved view, read like browse-grid's preferences: the server snapshot is "nothing
  // saved", so first paint matches the server and the saved view lands after hydration.
  const raw = useSyncExternalStore(subscribe, () => readView(storageKey), () => null);
  const view = useMemo<ViewState>(() => {
    try { return raw ? sanitizeView(JSON.parse(raw), ROSTER_COLUMNS) : EMPTY_VIEW; } catch { return EMPTY_VIEW; }
  }, [raw]);
  const setView = (v: ViewState) => writeView(storageKey, v);
  const [menu, setMenu] = useState<MenuState>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);

  // Saved-but-not-yet-reloaded cell values, shown over the server's rows.
  const [overlay, setOverlay] = useState<Overlay>({});
  const live = useMemo(() => rows.map((r): RosterRow => (overlay[r.id] ? ({ ...r, ...overlay[r.id] } as RosterRow) : r)), [rows, overlay]);

  const cols = ROSTER_COLUMNS;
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
    const a = Object.assign(document.createElement("a"), { href: url, download: "members.csv" });
    a.click(); URL.revokeObjectURL(url);
  };

  // ---------- cells: select, edit, clipboard, undo ----------
  const flat = groups.flatMap((g) => (view.group && view.collapsed.includes(g.key) ? [] : g.rows));
  const byId = useMemo(() => new Map(live.map((r) => [r.id, r])), [live]);
  const [sel, setSel] = useState<{ a: Pos; f: Pos } | null>(null);
  type Editing = Pos & { text: string; typed: boolean };
  const [edit, setEditState] = useState<Editing | null>(null);
  // Mirrors `edit` for handlers that run after a re-render was queued (Enter then blur).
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
    if (sel) document.querySelector(`[data-cell="${sel.f.r}:${sel.f.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sel]);

  const rng = sel && { r0: Math.min(sel.a.r, sel.f.r), r1: Math.max(sel.a.r, sel.f.r), c0: Math.min(sel.a.c, sel.f.c), c1: Math.max(sel.a.c, sel.f.c) };
  const canEdit = (r: RosterRow | undefined, key: string): key is EditKey => !!r && r.kind === "member" && isEditKey(key);
  /** The text a cell copies / starts editing with: editable cells as typed, others as shown. */
  const rawOf = (r: RosterRow, key: string) => (canEdit(r, key) ? rawCell(key, stored(r, key)) : cellText(col(key), r, view));

  /** Store typed / pasted / cleared text in cells. `record`: an undo step (undo and redo pass false). */
  const apply = (cells: { userId: string; key: EditKey; text: string }[], record = true): Change[] => {
    const next: Overlay = { ...overlay };
    const list: Change[] = [];
    const errors: string[] = [];
    for (const { userId, key, text } of cells) {
      const r = byId.get(userId);
      if (!canEdit(r, key)) continue;
      const p = parseCell(key, text);
      if ("error" in p) { errors.push(p.error); continue; }
      const before = rawCell(key, next[userId]?.[EDITABLE[key]] !== undefined ? next[userId][EDITABLE[key]]! : stored(r!, key));
      const after = rawCell(key, p.value);
      if (before === after) continue;
      next[userId] = { ...next[userId], [EDITABLE[key]]: p.value };
      list.push({ userId, key, before, after });
    }
    if (errors.length) setStatus((st) => ({ ...st, msg: errors[0], bad: true }));
    if (!list.length) return list;
    setOverlay(next);
    if (record) { undoStack.current.push(list); redoStack.current = []; }
    setStatus((st) => ({ saving: st.saving + 1, msg: errors[0], bad: !!errors.length }));
    const revert = () => setOverlay((o) => {
      const out = { ...o };
      for (const c of list) {
        const p = parseCell(c.key, c.before);
        if (!("error" in p)) out[c.userId] = { ...out[c.userId], [EDITABLE[c.key]]: p.value };
      }
      return out;
    });
    updateMemberCells(list.map((c) => ({ userId: c.userId, key: c.key, value: c.after }))).then((res) => {
      if ("error" in res) revert();
      const msg = "error" in res ? res.error : res.errors[0];
      setStatus((st) => ({ saving: st.saving - 1, msg: msg ?? (st.bad ? st.msg : st.saving > 1 ? undefined : "All changes saved"), bad: !!msg || (st.bad && !!st.msg) }));
    }, () => { revert(); setStatus((st) => ({ saving: st.saving - 1, msg: "Couldn’t save — check your connection and try again.", bad: true })); });
    return list;
  };
  const undo = () => { const step = undoStack.current.pop(); if (step) { apply(step.map((c) => ({ userId: c.userId, key: c.key, text: c.before })), false); redoStack.current.push(step); } };
  const redo = () => { const step = redoStack.current.pop(); if (step) { apply(step.map((c) => ({ userId: c.userId, key: c.key, text: c.after })), false); undoStack.current.push(step); } };

  const cellsIn = (r: { r0: number; r1: number; c0: number; c1: number }) => {
    const out: { row: RosterRow; key: string }[][] = [];
    for (let i = r.r0; i <= r.r1; i++) { const row = flat[i]; if (row) out.push(visible.slice(r.c0, r.c1 + 1).map((c) => ({ row, key: c.key }))); }
    return out;
  };
  const clear = () => {
    if (!rng) return;
    const cells = cellsIn(rng).flat().filter((x) => canEdit(x.row, x.key));
    if (!cells.length && rng) setStatus((st) => ({ ...st, msg: "Those cells can’t be edited here.", bad: true }));
    apply(cells.map((x) => ({ userId: x.row.id, key: x.key as EditKey, text: "" })));
  };
  const startEdit = (p: Pos, text?: string) => {
    const r = flat[p.r], key = visible[p.c]?.key;
    if (!r || !key) return;
    if (!canEdit(r, key)) {
      setStatus((st) => ({ ...st, msg: r.kind === "pending" ? "Pending sign-ups can be edited once they join." : key === "email" ? "Email is their login — it can’t be changed here." : "Change the role with its menu.", bad: true }));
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
    if (save && r && key && canEdit(r, key)) apply([{ userId: r.id, key, text: e.text }]);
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
    else if (k.length === 1) { e.preventDefault(); startEdit(sel.f, k); }
  };
  const onCopy = (e: RClipboardEvent, cut = false) => {
    if (!rng) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", cellsIn(rng).map((row) => row.map((x) => rawOf(x.row, x.key).replace(/[\t\n]/g, " ")).join("\t")).join("\n"));
    if (cut) clear();
  };
  const onPaste = (e: RClipboardEvent) => {
    if (!sel || !rng) return;
    e.preventDefault();
    const grid = parseClip(e.clipboardData.getData("text/plain"));
    if (!grid.length) return;
    // One value into a bigger selection fills it (like Sheets); otherwise the block lands at the top-left.
    const single = grid.length === 1 && grid[0].length === 1;
    const area = single ? rng : clampArea({ r0: rng.r0, c0: rng.c0, r1: rng.r0 + grid.length - 1, c1: rng.c0 + Math.max(...grid.map((g) => g.length)) - 1 });
    const cells = cellsIn(area).flatMap((row, i) => row.map((x, j) => ({ ...x, text: single ? grid[0][0] : grid[i]?.[j] })))
      .filter((x): x is { row: RosterRow; key: EditKey; text: string } => x.text !== undefined && canEdit(x.row, x.key));
    apply(cells.map((x) => ({ userId: x.row.id, key: x.key, text: x.text })));
    setSel({ a: { r: area.r0, c: area.c0 }, f: { r: area.r1, c: area.c1 } });
  };
  const clampArea = (a: { r0: number; r1: number; c0: number; c1: number }) => ({ ...a, r1: Math.min(a.r1, flat.length - 1), c1: Math.min(a.c1, visible.length - 1) });

  const onCellDown = (e: RMouseEvent, p: Pos) => {
    if (e.button !== 0 || (e.target as Element).closest("button, select, input, a, form")) return;
    if (edit && edit.r === p.r && edit.c === p.c) return;
    e.preventDefault();
    if (edit) finish(true);
    setSel(e.shiftKey && sel ? { a: sel.a, f: p } : { a: p, f: p });
    dragging.current = true;
    focusSink();
  };

  const content = (c: SheetColumn<RosterRow>, r: RosterRow): { node: ReactNode; className?: string } => {
    const text = cellText(c, r, view);
    if (c.key === "name") return { node: <>{text || "—"}{r.isSelf && " (you)"}</>, className: "font-medium whitespace-nowrap" };
    if (c.key === "address") return { node: text || "—", className: "max-w-[220px]" };
    if (c.key === "passengers" && (view.formats.passengers ?? "num") === "num")
      return { node: r.car_passengers > 0 ? <><Icon name="car" /> {r.car_passengers}</> : "0" };
    if (c.key === "role") {
      if (r.kind === "pending") return { node: <span className="chip !py-0 text-[10px]" style={{ background: "#fef3c7", borderColor: "transparent", color: "#92400e" }}>pending sign-up</span> };
      if (r.isSelf) return { node: <span style={{ color: "var(--g-grey-600)" }}>{r.role} (you)</span> };
      return { node: (
        <form action={setMemberRole} className="flex items-center gap-1">
          <input type="hidden" name="user_id" value={r.id} />
          <select name="role" defaultValue={r.role} className="input py-0.5 text-xs w-auto"><option value="member">member</option><option value="admin">admin</option></select>
          <button className="btn-text py-0.5 text-xs">Set</button>
        </form>
      ) };
    }
    return { node: text || "—", className: c.type === "date" ? "whitespace-nowrap" : undefined };
  };

  const cell = (c: SheetColumn<RosterRow>, r: RosterRow, ri: number, ci: number) => {
    const { node, className } = content(c, r);
    const selected = !!rng && ri >= rng.r0 && ri <= rng.r1 && ci >= rng.c0 && ci <= rng.c1;
    const current = sel?.f.r === ri && sel.f.c === ci;
    const editing = edit?.r === ri && edit.c === ci;
    return (
      <td key={c.key} data-cell={`${ri}:${ci}`}
        className={[className, "sheet-cell", selected && "cell-sel", current && "cell-cur", editing && "relative"].filter(Boolean).join(" ")}
        onMouseDown={(e) => onCellDown(e, { r: ri, c: ci })}
        onMouseEnter={() => { if (dragging.current && sel) setSel({ a: sel.a, f: { r: ri, c: ci } }); }}
        onDoubleClick={() => startEdit({ r: ri, c: ci })}>
        {node}
        {editing && (
          <input autoFocus value={edit.text} aria-label={`Edit ${c.label}`} className="cell-edit" style={{ width: `max(100%, ${edit.text.length + 3}ch)` }}
            onChange={(e) => setEdit({ ...edit, text: e.target.value })}
            onBlur={() => finish(true, undefined, false)}
            onKeyDown={(e) => {
              const k = e.key;
              if (k === "Enter") { e.preventDefault(); finish(true, { r: e.shiftKey ? -1 : 1, c: 0 }); }
              else if (k === "Tab") { e.preventDefault(); finish(true, { r: 0, c: e.shiftKey ? -1 : 1 }); }
              else if (k === "Escape") { e.preventDefault(); finish(false, { r: 0, c: 0 }); }
              // Started by typing: the arrows save and move, like Sheets. Started by
              // double-click / Enter they move the caret.
              else if (edit.typed && k.startsWith("Arrow")) {
                e.preventDefault();
                finish(true, { ArrowUp: { r: -1, c: 0 }, ArrowDown: { r: 1, c: 0 }, ArrowLeft: { r: 0, c: -1 }, ArrowRight: { r: 0, c: 1 } }[k]);
              }
            }} />
        )}
      </td>
    );
  };

  const actions = (r: RosterRow) => (
    <td className="whitespace-nowrap">
      {r.kind === "pending"
        ? <ConfirmForm action={removePending} message={`Remove pending member ${r.email}?`}><input type="hidden" name="email" value={r.email} /><button className="btn-danger-text py-0.5 text-xs">Remove</button></ConfirmForm>
        : !r.isSelf && <ConfirmForm action={removeMember} message={`Remove ${r.full_name || r.email} from the team?`}><input type="hidden" name="user_id" value={r.id} /><button className="btn-danger-text py-0.5 text-xs">Remove</button></ConfirmForm>}
    </td>
  );

  const chips: { label: string; clear: () => void }[] = [
    ...(view.sort ? [{ label: `${SORT_LABELS[col(view.sort.key).type][view.sort.dir === "asc" ? 0 : 1].replace("Sort ", `Sort ${col(view.sort.key).label}: `)}`, clear: () => update({ sort: undefined }) }] : []),
    ...Object.keys(view.filters).map((k) => ({ label: `Filter: ${col(k).label}`, clear: () => update({ filters: withoutKey(view.filters, k) }) })),
    ...(view.group ? [{ label: `Grouped by ${col(view.group).label}`, clear: () => update({ group: undefined, collapsed: [] }) }] : []),
  ];
  const isDefault = JSON.stringify(view) === JSON.stringify(EMPTY_VIEW);
  let n = 0; // visible row number, across groups

  return (
    <div className="sheet-wrap">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs" style={{ borderColor: "var(--g-grey-300)", background: "var(--g-green-soft)", color: "var(--g-green)" }}>
        <span className="font-medium"><Icon name="table" /> Roster</span>
        <span style={{ color: "var(--g-grey-600)" }}>· {shown === rows.length ? `${rows.length} rows` : `${shown} of ${rows.length} rows`} · double-click a cell to edit · ▾ on a header for sort / filter / group</span>
        {(status.saving > 0 || status.msg) && (
          <span role="status" style={{ color: status.bad ? "var(--g-red)" : "var(--g-grey-600)" }}>
            {status.saving > 0 ? "Saving…" : ""}{status.saving > 0 && status.msg ? " · " : ""}{status.msg}
            {status.msg && <button type="button" className="ml-1" onClick={() => setStatus((st) => ({ ...st, msg: undefined, bad: false }))} aria-label="Dismiss"><Icon name="x" /></button>}
          </span>
        )}
        <span className="flex-1" />
        <label className="flex items-center gap-1 rounded border bg-white px-2 py-0.5" style={{ borderColor: "var(--g-grey-300)", color: "var(--g-grey-600)" }}>
          <Icon name="search" />
          <input value={view.search} onChange={(e) => update({ search: e.target.value })} placeholder="Search" aria-label="Search the roster" className="w-36 bg-transparent text-xs outline-none" style={{ color: "var(--g-grey-900)" }} />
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
      <textarea ref={sink} aria-label="Roster cells — arrows move, Enter edits, Ctrl/⌘ C X V Z copy, cut, paste, undo" readOnly={false} value="" onChange={() => {}}
        onKeyDown={onSinkKey} onCopy={(e) => onCopy(e)} onCut={(e) => onCopy(e, true)} onPaste={onPaste}
        className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0" tabIndex={-1} />
      <table className="gsheet">
        <thead>
          <tr><th className="gutter" />{Array.from({ length: visible.length + 1 }, (_, i) => <th key={i} className="gutter">{String.fromCharCode(65 + i)}</th>)}</tr>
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
            <th />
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
                  <td colSpan={visible.length + 1}>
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
                return (
                  <tr key={r.id} className={r.kind === "pending" ? "pending" : undefined} style={r.kind === "pending" ? { color: "var(--g-grey-600)" } : undefined}>
                    <td className="gutter">{n}</td>
                    {visible.map((c, ci) => cell(c, r, ri, ci))}
                    {actions(r)}
                  </tr>
                );
              })}
              </Fragment>
            );
          })}
          {shown === 0 && <tr><td className="gutter" /><td colSpan={visible.length + 1} className="p-3" style={{ color: "var(--g-grey-600)" }}>{rows.length ? "No rows match this view." : "No members yet."}</td></tr>}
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
          values={distinctValues(col(menu.key), applyView(rows, cols, { ...view, filters: withoutKey(view.filters, menu.key), group: undefined }).flatMap((g) => g.rows), view)}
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

function ColumnMenu({ col, view, at, onClose, onSub, onFormat, onSort, onFilter, onGroup, onHide }: {
  col: SheetColumn<RosterRow>; view: ViewState; at: NonNullable<MenuState>; onClose: () => void; onSub: (s?: "type" | "sort") => void;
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

function FilterPanel({ col, at, values, current, view, onClose, onApply }: {
  col: SheetColumn<RosterRow>; at: NonNullable<MenuState>; values: (string | null)[]; current?: Filter; view: ViewState;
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
