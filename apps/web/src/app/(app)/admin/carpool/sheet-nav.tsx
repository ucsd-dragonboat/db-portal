"use client";

// Google-Sheets keyboard behaviour for the carpool builder. Every navigable cell is a
// <SheetCell ck="…"> — the key says what the cell is (the builder knows how to read,
// clear and fill it). Click selects, shift-click / drag on an empty cell extends,
// arrows move to the nearest cell on screen (so it works across GOING, BACK and the
// TOTAL panel, whatever their shapes), typing or Enter or double-click edits, Enter
// commits and moves down, Tab right, Delete/Backspace clears, Ctrl/⌘ C X V copy, cut,
// paste (blocks from Google Sheets too), Ctrl/⌘ Z / Shift+Z / Y undo and redo.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export type Move = "up" | "down" | "left" | "right";
type Sel = { a: string; f: string };
type Editing = { key: string; initial: string | null };

export type SheetOps = {
  /** Clear these cells (Delete / Backspace / cut). */
  clear: (keys: string[]) => void;
  /** Fill cells from text (paste); pairs come top-left first. */
  paste: (pairs: { key: string; text: string }[]) => void;
  undo: () => void;
  redo: () => void;
};

type Ctx = {
  sel: Sel | null;
  inRange: (key: string) => boolean;
  editing: Editing | null;
  down: (e: React.MouseEvent, key: string) => void;
  enter: (key: string) => void;
  edit: (key: string, initial?: string | null) => void;
  /** End editing; `move` = where the selection goes next (Enter → down, Tab → right). */
  finish: (move: Move | null) => void;
};

const SheetCtx = createContext<Ctx | null>(null);

const esc = (k: string) => k.replace(/["\\]/g, "\\$&");

export function SheetNavProvider({ ops, children }: { ops: SheetOps; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const sink = useRef<HTMLTextAreaElement>(null);
  const opsRef = useRef(ops);
  useEffect(() => { opsRef.current = ops; });
  const [sel, setSelState] = useState<Sel | null>(null);
  // Keys highlighted as the selected range (worked out from positions when it changes).
  const [rangeSet, setRangeSet] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<Editing | null>(null);
  const dragging = useRef(false);

  const cells = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-ck]") ?? [])];
  const el = (key: string) => box.current?.querySelector<HTMLElement>(`[data-ck="${esc(key)}"]`) ?? null;
  const focusSink = () => sink.current?.focus({ preventScroll: true });

  /** The nearest cell from `key` in a direction, by on-screen position. */
  const neighbor = (key: string, dir: Move): string | null => {
    const from = el(key)?.getBoundingClientRect();
    if (!from) return null;
    let best: string | null = null, bestScore = Infinity;
    for (const c of cells()) {
      const r = c.getBoundingClientRect();
      if (c.dataset.ck === key || !r.width) continue;
      const vert = dir === "up" || dir === "down";
      const gap = dir === "down" ? r.top - from.bottom : dir === "up" ? from.top - r.bottom : dir === "right" ? r.left - from.right : from.left - r.right;
      if (gap < -2) continue;
      const overlap = vert ? r.left < from.right - 1 && r.right > from.left + 1 : r.top < from.bottom - 1 && r.bottom > from.top + 1;
      const off = vert ? Math.abs((r.left + r.right) / 2 - (from.left + from.right) / 2) : Math.abs((r.top + r.bottom) / 2 - (from.top + from.bottom) / 2);
      const score = (overlap ? 0 : 1e7) + gap * 1000 + off;
      if (score < bestScore) { bestScore = score; best = c.dataset.ck ?? null; }
    }
    return best;
  };

  /** Cells inside the rectangle spanned by the anchor and focus cells, in reading order. */
  const rangeCells = (s: Sel): HTMLElement[] => {
    const a = el(s.a)?.getBoundingClientRect(), f = el(s.f)?.getBoundingClientRect();
    if (!a || !f) return [];
    const L = Math.min(a.left, f.left) - 1, R = Math.max(a.right, f.right) + 1, T = Math.min(a.top, f.top) - 1, B = Math.max(a.bottom, f.bottom) + 1;
    return cells().filter((c) => {
      const r = c.getBoundingClientRect();
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      return r.width > 0 && x >= L && x <= R && y >= T && y <= B;
    }).sort((p, q) => { const r1 = p.getBoundingClientRect(), r2 = q.getBoundingClientRect(); return Math.round(r1.top - r2.top) || r1.left - r2.left; });
  };
  const setSel = (next: Sel | null) => {
    setSelState(next);
    setRangeSet(next && next.a !== next.f ? new Set(rangeCells(next).map((c) => c.dataset.ck!)) : new Set());
  };
  const select = (key: string, extend: boolean) => {
    setSel(extend && sel ? { a: sel.a, f: key } : { a: key, f: key });
    el(key)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  // Clicking anywhere outside the sheet drops the selection.
  useEffect(() => {
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) { setSelState(null); setRangeSet(new Set()); setEditing(null); } };
    const up = () => { dragging.current = false; };
    document.addEventListener("mousedown", off);
    document.addEventListener("mouseup", up);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("mouseup", up); };
  }, []);

  const ctx: Ctx = {
    sel, editing,
    inRange: (key) => rangeSet.has(key),
    down: (e, key) => {
      if (e.button !== 0 || (e.target as Element).closest("button, input, select, textarea, a")) return;
      if (editing?.key === key) return;
      if (editing) setEditing(null);
      select(key, e.shiftKey);
      // Empty cells drag-select a range; filled names keep native drag-and-drop.
      const filled = !!(e.target as Element).closest("[draggable=true]");
      if (!filled) { e.preventDefault(); dragging.current = true; }
      setTimeout(focusSink, 0);
    },
    enter: (key) => { if (dragging.current && sel && sel.f !== key) setSel({ a: sel.a, f: key }); },
    edit: (key, initial = null) => {
      if (el(key)?.dataset.edit !== "1") return;
      setSel({ a: key, f: key });
      setEditing({ key, initial });
    },
    finish: (move) => {
      const key = editing?.key;
      setEditing(null);
      if (key && move) {
        // Let the commit render first (a new car can add cells), then move.
        setTimeout(() => { const n = neighbor(key, move); if (n) select(n, false); }, 0);
      }
      setTimeout(focusSink, 0);
    },
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!sel) return;
    const k = e.key, mod = e.metaKey || e.ctrlKey;
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) opsRef.current.redo(); else opsRef.current.undo(); return; }
    if (mod && k.toLowerCase() === "y") { e.preventDefault(); opsRef.current.redo(); return; }
    if (mod || e.altKey) return; // copy / cut / paste arrive as their own events
    const arrows: Record<string, Move> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (arrows[k]) {
      e.preventDefault();
      const n = neighbor(sel.f, arrows[k]);
      if (n) select(n, e.shiftKey);
    } else if (k === "Tab") {
      e.preventDefault();
      const n = neighbor(sel.f, e.shiftKey ? "left" : "right");
      if (n) select(n, false);
    } else if (k === "Enter" || k === "F2") { e.preventDefault(); ctx.edit(sel.f); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); opsRef.current.clear(rangeCells(sel).map((c) => c.dataset.ck!)); }
    else if (k === "Escape") setSel(null);
    else if (k.length === 1) { e.preventDefault(); ctx.edit(sel.f, k); }
  };
  const copyText = (s: Sel) => {
    const rows: { y: number; parts: string[] }[] = [];
    for (const c of rangeCells(s)) {
      const y = Math.round(c.getBoundingClientRect().top);
      const row = rows.find((r) => Math.abs(r.y - y) < 4);
      const t = (c.dataset.text ?? "").replace(/[\t\n]/g, " ");
      if (row) row.parts.push(t); else rows.push({ y, parts: [t] });
    }
    return rows.map((r) => r.parts.join("\t")).join("\n");
  };
  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (!sel) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", copyText(sel));
    if (cut) opsRef.current.clear(rangeCells(sel).map((c) => c.dataset.ck!));
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (!sel) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/\r?\n$/, "");
    if (!text) return;
    const grid = text.split(/\r?\n/).map((l) => l.split("\t"));
    const start = rangeCells(sel)[0]?.dataset.ck ?? sel.f;
    const pairs: { key: string; text: string }[] = [];
    let rowStart: string | null = start;
    for (let i = 0; i < grid.length && rowStart; i++) {
      let key: string | null = rowStart;
      for (let j = 0; j < grid[i].length && key; j++) {
        if (el(key)?.dataset.edit === "1") pairs.push({ key, text: grid[i][j].trim() });
        key = j + 1 < grid[i].length ? neighbor(key, "right") : null;
      }
      rowStart = i + 1 < grid.length ? neighbor(rowStart, "down") : null;
    }
    if (pairs.length) opsRef.current.paste(pairs);
  };

  return (
    <SheetCtx.Provider value={ctx}>
      <div ref={box} className="relative">
        <textarea ref={sink} aria-label="Carpool sheet — arrows move, type or Enter to edit, Ctrl/⌘ C X V Z copy, cut, paste, undo"
          value="" onChange={() => {}} onKeyDown={onKey} onCopy={(e) => onCopy(e, false)} onCut={(e) => onCopy(e, true)} onPaste={onPaste}
          className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0" tabIndex={-1} />
        {children}
      </div>
    </SheetCtx.Provider>
  );
}

export type CellEdit =
  /** Type-ahead over `options`; `onFree` takes text that matches nobody (else it's ignored). */
  | { kind: "name"; options: { id: string; name: string }[]; onPick: (id: string) => void; onFree?: (text: string) => void; onClear?: () => void }
  | { kind: "text"; onCommit: (text: string) => void; maxLength?: number };

/** One navigable cell. `text` is what copy takes; `edit` makes it typeable. */
export function SheetCell({ ck, text, edit, className = "", style, children, title, ...rest }: {
  ck: string; text: string; edit?: CellEdit; className?: string; style?: React.CSSProperties; children?: ReactNode; title?: string;
} & Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDragLeave" | "onDrop" | "draggable" | "onDragStart">) {
  const ctx = useContext(SheetCtx);
  const current = ctx?.sel?.f === ck;
  const ranged = !!ctx?.inRange(ck);
  const editing = ctx?.editing?.key === ck ? ctx.editing : null;
  const shadow = [current && "inset 0 0 0 2px #1a73e8", ranged && "inset 0 0 0 999px rgba(26,115,232,0.12)"].filter(Boolean).join(", ");
  return (
    <div data-ck={ck} data-text={text} data-edit={edit ? "1" : undefined} title={title}
      className={`${className} ${editing ? "relative z-20" : ""}`}
      style={{ ...style, ...(shadow ? { boxShadow: shadow } : {}) }}
      onMouseDown={ctx ? (e) => ctx.down(e, ck) : undefined}
      onMouseEnter={ctx ? () => ctx.enter(ck) : undefined}
      onDoubleClick={ctx && edit ? () => ctx.edit(ck) : undefined}
      {...rest}>
      {editing && edit && ctx ? <EditBox edit={edit} initial={editing.initial ?? text} replace={editing.initial != null} finish={ctx.finish} /> : children}
    </div>
  );
}

/** The in-cell editor: a text box over the cell (with suggestions for names). */
function EditBox({ edit, initial, replace, finish }: { edit: CellEdit; initial: string; replace: boolean; finish: (m: Move | null) => void }) {
  const [v, setV] = useState(initial);
  const [hi, setHi] = useState(0);
  const done = useRef(false);
  const t = v.trim().toLowerCase();
  const matches = edit.kind === "name" && t ? edit.options.filter((o) => o.name.toLowerCase().includes(t)).slice(0, 8) : [];
  const commit = (move: Move | null, pick?: { id: string; name: string }) => {
    if (done.current) return;
    done.current = true;
    if (!replace && v === initial) { finish(move); return; } // opened and left as it was
    if (edit.kind === "text") edit.onCommit(v);
    else if (pick) edit.onPick(pick.id);
    else if (!v.trim()) { if (initial) edit.onClear?.(); }
    else if (v.trim() !== initial.trim()) {
      const exact = edit.options.find((o) => o.name.toLowerCase() === t);
      if (exact) edit.onPick(exact.id);
      else edit.onFree?.(v.trim());
    }
    finish(move);
  };
  return (
    <>
      <input autoFocus value={v} maxLength={edit.kind === "text" ? edit.maxLength : undefined}
        onFocus={(e) => { if (!replace) e.target.select(); else e.target.setSelectionRange(e.target.value.length, e.target.value.length); }}
        onChange={(e) => { setV(e.target.value); setHi(0); }}
        onBlur={() => commit(null)}
        onKeyDown={(e) => {
          const listing = matches.length > 0;
          if (listing && e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
          else if (listing && e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            const move: Move = e.key === "Tab" ? (e.shiftKey ? "left" : "right") : e.shiftKey ? "up" : "down";
            // An exactly typed name wins over the first suggestion (unless one was arrowed to).
            const exact = matches.find((o) => o.name.toLowerCase() === t);
            commit(move, !listing ? undefined : hi === 0 && exact ? exact : matches[hi]);
          } else if (e.key === "Escape") { e.preventDefault(); done.current = true; finish(null); }
        }}
        className="absolute inset-0 w-full min-w-[100px] bg-white px-1 text-[13px] outline-none"
        style={{ boxShadow: "inset 0 0 0 2px #1a73e8" }} />
      {matches.length > 0 && (
        <ul className="absolute left-0 top-full z-30 max-h-52 w-56 overflow-y-auto border bg-white text-[13px] shadow-lg" style={{ borderColor: "#e0e0e0" }}>
          {matches.map((o, i) => (
            <li key={o.id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); commit("down", o); }}
                className={`w-full truncate px-2 py-1 text-left ${i === hi ? "bg-sky-100" : "hover:bg-slate-50"}`}>{o.name}</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
