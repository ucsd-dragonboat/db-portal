"use client";

// The Statistics tabs' sheets (components/data-sheet.tsx). Admins type a new total into
// any count and it saves at once (lib/stat-cells.ts); everyone can select and copy.
// Distance is kept in km and shown in miles or km (the slider, remembered per browser).
// Driver Statistics also shows each driver's share of the gas fund, by times drove and
// by distance drove, in grey inside those cells.

import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { gasPayouts } from "@db/carpool";
import DataSheet, { type SheetEdit } from "@/components/data-sheet";
import type { SheetColumn } from "@/lib/sheet-view";
import { isStatKey, kmTo, parseStat, toKm, type DistanceUnit, type StatKey } from "@/lib/stat-cells";
import { recountDrives, setGasFund, setGasFundNote, updateStatCells } from "../admin/actions";
import DrivesInfo from "./drives-info";

export type StatRow = {
  id: string; name: string; isSelf: boolean;
  attendance: number; drives: number; km: number; minutes: number;
  /** Times Drove ⓘ: which events they drove for. */
  breakdown: { label: string; count: number }[];
};

// ---------- miles / km, remembered in this browser (both tabs) ----------
const UNIT_KEY = "stats-distance-unit";
const unitListeners = new Set<() => void>();
let unitMemory: DistanceUnit | null = null;
const readUnit = (): DistanceUnit => {
  if (unitMemory) return unitMemory;
  try { return localStorage.getItem(UNIT_KEY) === "km" ? "km" : "mi"; } catch { return "mi"; }
};
function writeUnit(u: DistanceUnit) {
  unitMemory = u;
  try { localStorage.setItem(UNIT_KEY, u); } catch { /* blocked */ }
  unitListeners.forEach((l) => l());
}
const subscribeUnit = (l: () => void) => { unitListeners.add(l); return () => { unitListeners.delete(l); }; };
const useUnit = () => useSyncExternalStore(subscribeUnit, readUnit, () => "mi" as DistanceUnit);

// ---------- columns ----------
const blank = (v: unknown) => v == null || v === "";
const num = (v: unknown) => (blank(v) ? "" : String(v));
const fixed1 = (v: unknown) => (blank(v) ? "" : (Math.round(Number(v) * 10) / 10).toFixed(1));
const NAME: SheetColumn<StatRow> = { key: "name", label: "Name", type: "text", get: (r) => r.name };
const ATTENDANCE: SheetColumn<StatRow> = { key: "attendance", label: "Attendance", type: "number", get: (r) => r.attendance, summary: ["sum", "avg"] };
const DRIVES: SheetColumn<StatRow> = { key: "drives", label: "Times Drove", type: "number", get: (r) => r.drives, summary: ["sum"] };
const MINUTES: SheetColumn<StatRow> = { key: "minutes", label: "Minutes Drove", type: "number", get: (r) => r.minutes, summary: ["sum"],
  formats: [{ key: "min", label: "Minutes", fmt: num }, { key: "hm", label: "Hours + minutes", fmt: (v) => (blank(v) ? "" : `${Math.floor(Number(v) / 60)}h ${Math.round(Number(v) % 60)}m`) }] };
const distance = (unit: DistanceUnit): SheetColumn<StatRow> => ({
  key: "distance", label: `Distance Drove (${unit})`, type: "number", get: (r) => kmTo(r.km, unit), summary: ["sum"],
  formats: [{ key: "d1", label: "1 decimal", fmt: fixed1 }, { key: "d0", label: "Whole numbers", fmt: (v) => (blank(v) ? "" : String(Math.round(Number(v)))) }],
});
const COLUMNS = {
  general: { mi: [NAME, ATTENDANCE, DRIVES, distance("mi"), MINUTES], km: [NAME, ATTENDANCE, DRIVES, distance("km"), MINUTES] },
  drivers: { mi: [NAME, DRIVES, distance("mi"), MINUTES], km: [NAME, DRIVES, distance("km"), MINUTES] },
};

// ---------- editing (admins) ----------
/** Cells hold km; they're typed, copied and shown in the slider's unit. */
const makeEdit = (unit: DistanceUnit): SheetEdit<StatRow> => {
  const field = (key: StatKey) => (key === "distance" ? "km" : key);
  return {
    canEdit: (_, key) => isStatKey(key),
    whyNot: (_, key) => (key === "name" ? "Change names on the Members page." : "This cell can’t be edited."),
    get: (r, key) => (isStatKey(key) ? r[field(key)] : null),
    set: (r, key, v) => (isStatKey(key) ? { ...r, [field(key)]: Number(v) } : r),
    parse: (key, text) => {
      if (!isStatKey(key)) return { error: "This cell can’t be edited." };
      if (key !== "distance") return parseStat(key, text);
      const p = parseStat(key, text.trim().replace(/\s*(mi|miles?|km)$/i, ""));
      return "error" in p ? p : { value: toKm(Math.round(p.value * 10) / 10, unit) }; // to the 0.1 shown
    },
    raw: (key, v) => (key === "distance" ? fixed1(blank(v) ? v : kmTo(Number(v), unit)) : num(v)),
    // The page sends what was typed; the server stores distance in km.
    save: (changes) => updateStatCells(changes.map((c) => ({
      userId: c.id, key: c.key,
      value: c.key === "distance" && !Number.isNaN(Number(c.value)) ? String(toKm(Number(c.value), unit)) : c.value,
    }))),
  };
};
const EDITS = { mi: makeEdit("mi"), km: makeEdit("km") };

function render(r: StatRow, c: SheetColumn<StatRow>, text: string) {
  if (c.key === "name") return { node: <>{text || "—"}{r.isSelf && " (you)"}</>, className: "font-medium whitespace-nowrap" };
  if (c.key === "drives") return { node: <span className="inline-flex items-center gap-1">{text}<DrivesInfo items={r.breakdown} /></span>, className: "whitespace-nowrap" };
  return { node: text, className: "whitespace-nowrap" };
}

export function GeneralSheet({ rows, orgId, isAdmin }: { rows: StatRow[]; orgId: string; isAdmin: boolean }) {
  const unit = useUnit();
  // Keyed by unit: undo steps are typed text in one unit, so switching starts fresh.
  return (
    <DataSheet key={unit} title="General Statistics" rows={rows} columns={COLUMNS.general[unit]} storageKey={`stats-general-view:${orgId}`}
      csvName="statistics.csv" emptyText="No members yet." edit={isAdmin ? EDITS[unit] : undefined} render={render}
      toolbar={<UnitSlider unit={unit} />} />
  );
}

export function DriverSheet({ rows, orgId, isAdmin, fund }: { rows: StatRow[]; orgId: string; isAdmin: boolean; fund: number | null }) {
  const unit = useUnit();
  // Each cell's share of the fund, from the totals as shown (so an edit moves it at once).
  // The split by distance is the same in miles or km.
  const decorate = useCallback((live: StatRow[]) => {
    const byDrives = gasPayouts(Object.fromEntries(live.map((r) => [r.id, r.drives])), fund);
    const byDistance = gasPayouts(Object.fromEntries(live.map((r) => [r.id, r.km])), fund);
    function payout(r: StatRow, key: string) {
      const p = key === "drives" ? byDrives[r.id] : key === "distance" ? byDistance[r.id] : undefined;
      return p === undefined ? null : <span className="ml-1" style={{ color: "#9aa0a6" }} title={`Estimated payout by ${key === "drives" ? "times" : "distance"} drove`}>(${p.toFixed(2)})</span>;
    }
    return payout;
  }, [fund]);
  return (
    <DataSheet key={unit} title="Driver Statistics" rows={rows} columns={COLUMNS.drivers[unit]} storageKey={`stats-driver-view:${orgId}`}
      csvName="driver-statistics.csv" emptyText="Nobody has driven yet." edit={isAdmin ? EDITS[unit] : undefined} render={render}
      decorate={decorate} toolbar={<UnitSlider unit={unit} />} />
  );
}

/** mi ⟷ km: a switch whose knob slides to the unit shown. */
function UnitSlider({ unit }: { unit: DistanceUnit }) {
  const km = unit === "km";
  return (
    <span className="flex items-center gap-1.5" style={{ color: "var(--g-grey-600)" }}>
      <span style={{ fontWeight: km ? 400 : 600, color: km ? undefined : "var(--g-grey-900)" }}>mi</span>
      <button type="button" role="switch" aria-checked={km} aria-label="Show distance in kilometers" onClick={() => writeUnit(km ? "mi" : "km")}
        className="relative h-4 w-8 rounded-full transition-colors" style={{ background: km ? "var(--g-green)" : "var(--g-grey-300)" }}>
        <span className="absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all" style={{ left: km ? "calc(100% - 14px)" : "2px" }} />
      </button>
      <span style={{ fontWeight: km ? 600 : 400, color: km ? "var(--g-grey-900)" : undefined }}>km</span>
    </span>
  );
}

/** Beside Driver Statistics: the gas fund total, big, and the admins' note under it.
 * Everyone sees both; admins edit them in place (leaving a box, or Enter on the amount,
 * saves). The per-driver split stays in grey in the sheet. */
export function GasFundPanel({ fund, note, isAdmin }: { fund: number | null; note: string | null; isAdmin: boolean }) {
  const amount = fund == null ? "" : fund.toFixed(2);
  return (
    <section className="card space-y-4 lg:sticky lg:top-4" aria-label="Gas fund">
      <div>
        <div className="text-xs font-medium uppercase tracking-wide" style={{ color: "var(--g-grey-600)" }}>Gas fund</div>
        {isAdmin
          ? <Saved initial={amount} save={setGasFund}>
              {(text, setText, done, cancel) => (
                <span className="flex items-baseline gap-1 text-5xl font-light" style={{ color: "var(--g-green)" }}>
                  $<input value={text} onChange={(e) => setText(e.target.value)} onBlur={done} inputMode="decimal" placeholder="0.00" aria-label="Gas fund in dollars"
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") cancel(); }}
                    className="w-full min-w-0 rounded bg-transparent outline-none focus:ring-2" style={{ color: "inherit" }} />
                </span>
              )}
            </Saved>
          : <div className="text-5xl font-light" style={{ color: fund == null ? "var(--g-grey-600)" : "var(--g-green)" }}>{fund == null ? "Not set" : `$${amount}`}</div>}
        <p className="mt-1 text-xs" style={{ color: "var(--g-grey-600)" }}>Each driver’s estimated share is in grey in the sheet — by times drove, and by distance drove.</p>
      </div>
      <div>
        <div className="label">About this fund</div>
        {isAdmin
          ? <Saved initial={note ?? ""} save={setGasFundNote}>
              {(text, setText, done) => (
                <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={done} rows={5} maxLength={2000}
                  placeholder="e.g. How it’s split, and when it gets paid out." aria-label="About this fund" className="input text-sm" />
              )}
            </Saved>
          : note
            ? <p className="whitespace-pre-wrap text-sm">{note}</p>
            : <p className="text-sm" style={{ color: "var(--g-grey-600)" }}>No description yet.</p>}
      </div>
    </section>
  );
}

/** A value an admin edits in place and saves when they leave the box. */
function Saved({ initial, save, children }: {
  initial: string; save: (v: string) => Promise<{ ok: true } | { error: string }>;
  children: (text: string, setText: (v: string) => void, done: () => void, cancel: () => void) => ReactNode;
}) {
  const [text, setText] = useState(initial);
  const [prev, setPrev] = useState(initial);
  const [state, setState] = useState<{ saving?: boolean; saved?: boolean; error?: string }>({});
  if (prev !== initial) { setPrev(initial); setText(initial); } // a save (or another admin's) came back from the server
  const done = async () => {
    if (text.trim() === initial.trim()) return;
    setState({ saving: true });
    const res = await save(text).catch(() => ({ error: "Couldn’t save — try again." }));
    setState("error" in res ? { error: res.error } : { saved: true });
  };
  return (
    <>
      {children(text, setText, done, () => setText(initial))}
      <div className="h-4 text-xs" role="status" style={{ color: state.error ? "var(--g-red)" : "var(--g-grey-600)" }}>
        {state.saving ? "Saving…" : state.error ?? (state.saved ? "Saved" : "")}
      </div>
    </>
  );
}

/** Admins: add the drives missing from past published carpools (empty cars, days with
 * no location) — the ones already counted stay as they are, so it's safe to re-run. */
export function RecountDrives() {
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--g-grey-600)" }}>
      <button type="button" className="btn-text py-1 text-xs" disabled={busy}
        onClick={async () => {
          setBusy(true); setState("Recounting… (routes each missing drive, can take a minute)");
          const r = await recountDrives();
          setBusy(false);
          setState("error" in r ? r.error
            : `${r.added ? `Added ${r.added} drive${r.added === 1 ? "" : "s"}` : "Already up to date"}${r.failed ? ` · ${r.failed} couldn’t be routed right now — recount again later` : ""}`);
        }}>
        Recount from published carpools
      </button>
      {state && <span>{state}</span>}
    </div>
  );
}
