"use client";

// The Statistics tabs' sheets (components/data-sheet.tsx). Admins type a new total into
// any count and it saves at once (lib/stat-cells.ts); everyone can select and copy.
// Driver Statistics also shows each driver's share of the gas fund, by times drove and
// by miles drove, in grey inside those cells.

import { useCallback, useState } from "react";
import { gasPayouts } from "@db/carpool";
import DataSheet, { type SheetEdit } from "@/components/data-sheet";
import type { SheetColumn } from "@/lib/sheet-view";
import { isStatKey, parseStat } from "@/lib/stat-cells";
import { setGasFund, updateStatCells } from "../admin/actions";
import DrivesInfo from "./drives-info";

export type StatRow = {
  id: string; name: string; isSelf: boolean;
  attendance: number; drives: number; miles: number; minutes: number;
  /** Times Drove ⓘ: which events they drove for. */
  breakdown: { label: string; count: number }[];
};

const num = (v: unknown) => (v == null || v === "" ? "" : String(v));
const NAME: SheetColumn<StatRow> = { key: "name", label: "Name", type: "text", get: (r) => r.name };
const ATTENDANCE: SheetColumn<StatRow> = { key: "attendance", label: "Attendance", type: "number", get: (r) => r.attendance, summary: ["sum", "avg"] };
const DRIVES: SheetColumn<StatRow> = { key: "drives", label: "Times Drove", type: "number", get: (r) => r.drives, summary: ["sum"] };
const MILES: SheetColumn<StatRow> = { key: "miles", label: "Miles Drove", type: "number", get: (r) => r.miles, summary: ["sum"],
  formats: [{ key: "d1", label: "1 decimal", fmt: (v) => (v == null || v === "" ? "" : Number(v).toFixed(1)) }, { key: "d0", label: "Whole miles", fmt: (v) => (v == null || v === "" ? "" : String(Math.round(Number(v)))) }] };
const MINUTES: SheetColumn<StatRow> = { key: "minutes", label: "Minutes Drove", type: "number", get: (r) => r.minutes, summary: ["sum"],
  formats: [{ key: "min", label: "Minutes", fmt: num }, { key: "hm", label: "Hours + minutes", fmt: (v) => (v == null || v === "" ? "" : `${Math.floor(Number(v) / 60)}h ${Math.round(Number(v) % 60)}m`) }] };
const GENERAL_COLUMNS = [NAME, ATTENDANCE, DRIVES, MILES, MINUTES];
const DRIVER_COLUMNS = [NAME, DRIVES, MILES, MINUTES];

const EDIT: SheetEdit<StatRow> = {
  canEdit: (_, key) => isStatKey(key),
  whyNot: (_, key) => (key === "name" ? "Change names on the Members page." : "This cell can’t be edited."),
  get: (r, key) => (isStatKey(key) ? r[key] : null),
  set: (r, key, v) => (isStatKey(key) ? { ...r, [key]: Number(v) } : r),
  parse: (key, text) => (isStatKey(key) ? parseStat(key, text) : { error: "This cell can’t be edited." }),
  raw: (_, v) => num(v),
  save: (changes) => updateStatCells(changes.map((c) => ({ userId: c.id, key: c.key, value: c.value }))),
};

function render(r: StatRow, c: SheetColumn<StatRow>, text: string) {
  if (c.key === "name") return { node: <>{text || "—"}{r.isSelf && " (you)"}</>, className: "font-medium whitespace-nowrap" };
  if (c.key === "drives") return { node: <span className="inline-flex items-center gap-1">{text}<DrivesInfo items={r.breakdown} /></span>, className: "whitespace-nowrap" };
  return { node: text, className: "whitespace-nowrap" };
}

export function GeneralSheet({ rows, orgId, isAdmin }: { rows: StatRow[]; orgId: string; isAdmin: boolean }) {
  return (
    <DataSheet title="General Statistics" rows={rows} columns={GENERAL_COLUMNS} storageKey={`stats-general-view:${orgId}`}
      csvName="statistics.csv" emptyText="No members yet." edit={isAdmin ? EDIT : undefined} render={render} />
  );
}

export function DriverSheet({ rows, orgId, isAdmin, fund }: { rows: StatRow[]; orgId: string; isAdmin: boolean; fund: number | null }) {
  // Each cell's share of the fund, from the totals as shown (so an edit moves it at once).
  const decorate = useCallback((live: StatRow[]) => {
    const byDrives = gasPayouts(Object.fromEntries(live.map((r) => [r.id, r.drives])), fund);
    const byMiles = gasPayouts(Object.fromEntries(live.map((r) => [r.id, r.miles])), fund);
    function payout(r: StatRow, key: string) {
      const p = key === "drives" ? byDrives[r.id] : key === "miles" ? byMiles[r.id] : undefined;
      return p === undefined ? null : <span className="ml-1" style={{ color: "#9aa0a6" }} title={`Estimated payout by ${key === "drives" ? "times" : "miles"} drove`}>(${p.toFixed(2)})</span>;
    }
    return payout;
  }, [fund]);
  return (
    <DataSheet title="Driver Statistics" rows={rows} columns={DRIVER_COLUMNS} storageKey={`stats-driver-view:${orgId}`}
      csvName="driver-statistics.csv" emptyText="Nobody has driven yet." edit={isAdmin ? EDIT : undefined} render={render}
      decorate={decorate} toolbar={<GasFund fund={fund} isAdmin={isAdmin} />} />
  );
}

/** The gas fund: shown to everyone, typed in by admins (Enter or leaving the box saves). */
function GasFund({ fund, isAdmin }: { fund: number | null; isAdmin: boolean }) {
  const shown = fund == null ? "" : String(fund);
  const [text, setText] = useState(shown);
  const [prev, setPrev] = useState(shown);
  const [state, setState] = useState<{ saving?: boolean; error?: string }>({});
  if (prev !== shown) { setPrev(shown); setText(shown); } // a save (or another admin's) came back from the server
  if (!isAdmin) return <span style={{ color: "var(--g-grey-600)" }}>Gas fund: <b style={{ color: "var(--g-grey-900)" }}>{fund == null ? "not set" : `$${fund.toFixed(2)}`}</b></span>;
  const save = async () => {
    if (text.trim() === shown) return;
    setState({ saving: true });
    const res = await setGasFund(text).catch(() => ({ error: "Couldn’t save — try again." }));
    setState("error" in res ? { error: res.error } : {});
  };
  return (
    <span className="flex items-center gap-1" style={{ color: "var(--g-grey-600)" }}>
      <label className="flex items-center gap-1">
        Gas fund
        <span className="flex items-center rounded border bg-white px-1.5 py-0.5" style={{ borderColor: "var(--g-grey-300)" }}>
          $<input value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setText(shown); }}
            inputMode="decimal" placeholder="0.00" aria-label="Gas fund in dollars" className="w-20 bg-transparent text-xs outline-none" style={{ color: "var(--g-grey-900)" }} />
        </span>
      </label>
      {state.saving && <span>Saving…</span>}
      {state.error && <span style={{ color: "var(--g-red)" }}>{state.error}</span>}
    </span>
  );
}
