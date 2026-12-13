"use client";

// The Members roster, as a sheet (components/data-sheet.tsx): sort / filter / group / hide
// from each header, and cells an admin edits like Google Sheets — each change saves at
// once. Email (their login) and Role (its own menu) aren't typed into; Remove asks first.

import Icon from "@/components/icon";
import ConfirmForm from "@/components/confirm-form";
import DataSheet, { type SheetEdit } from "@/components/data-sheet";
import { fmtBirthday } from "@/lib/birthday";
import type { Profile } from "@/lib/database.types";
import type { CellValue, SheetColumn, ViewState } from "@/lib/sheet-view";
import { removeMember, removePending, setMemberRole, updateMemberCells } from "../actions";
import { EDITABLE, isEditKey, parseCell, rawCell, type CellStored, type EditKey } from "@/lib/roster-cells";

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

const stored = (r: RosterRow, key: EditKey) => (r as unknown as Record<string, CellStored>)[EDITABLE[key]];

const EDIT: SheetEdit<RosterRow> = {
  canEdit: (r, key) => r.kind === "member" && isEditKey(key),
  whyNot: (r, key) => (r.kind === "pending" ? "Pending sign-ups can be edited once they join." : key === "email" ? "Email is their login — it can’t be changed here." : "Change the role with its menu."),
  get: (r, key) => (isEditKey(key) ? stored(r, key) : null),
  set: (r, key, v) => (isEditKey(key) ? ({ ...r, [EDITABLE[key]]: v } as RosterRow) : r),
  parse: (key, text) => (isEditKey(key) ? parseCell(key, text) : { error: "This cell can’t be edited." }),
  raw: (key, v) => (isEditKey(key) ? rawCell(key, v) : v == null ? "" : String(v)),
  save: (changes) => updateMemberCells(changes.map((c) => ({ userId: c.id, key: c.key, value: c.value }))),
};

function render(r: RosterRow, c: SheetColumn<RosterRow>, text: string, view: ViewState) {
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
  return undefined;
}

const actions = (r: RosterRow) => (
  <td className="whitespace-nowrap">
    {r.kind === "pending"
      ? <ConfirmForm action={removePending} message={`Remove pending member ${r.email}?`}><input type="hidden" name="email" value={r.email} /><button className="btn-danger-text py-0.5 text-xs">Remove</button></ConfirmForm>
      : !r.isSelf && <ConfirmForm action={removeMember} message={`Remove ${r.full_name || r.email} from the team?`}><input type="hidden" name="user_id" value={r.id} /><button className="btn-danger-text py-0.5 text-xs">Remove</button></ConfirmForm>}
  </td>
);

const rowStyle = (r: RosterRow) => (r.kind === "pending" ? { className: "pending", style: { color: "var(--g-grey-600)" } } : undefined);

export default function MembersSheet({ rows, orgId }: { rows: RosterRow[]; orgId: string }) {
  return (
    <DataSheet title="Roster" rows={rows} columns={ROSTER_COLUMNS} storageKey={`members-view:${orgId}`} csvName="members.csv" emptyText="No members yet."
      edit={EDIT} render={render} actions={actions} rowStyle={rowStyle} />
  );
}
