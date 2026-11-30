"use client";

import { useActionState, useState, type ReactNode } from "react";
import { addMember, importMembers, setMemberCap, updateMember, type AdminState } from "../actions";
import type { Profile } from "@/lib/database.types";

/** Latitude / longitude: a plain decimal box — no up/down stepper (a coordinate isn't a
 * count), still numbers-only and a decimal keypad on phones. */
const COORD = { type: "text", inputMode: "decimal", pattern: "-?[0-9]*\\.?[0-9]*", title: "A decimal number, e.g. 32.8801" } as const;

const FIELDS: { name: keyof Profile; label: string; type?: string; w?: string }[] = [
  { name: "full_name", label: "Name" }, { name: "email", label: "Email", type: "email" }, { name: "address", label: "Address", w: "w-64" },
  { name: "lat", label: "Latitude", type: "coord" }, { name: "lon", label: "Longitude", type: "coord" }, { name: "city", label: "City" }, { name: "zipcode", label: "Zipcode" },
];

export function AddMemberForm() {
  const [gen, setGen] = useState(0);
  return <AddInner key={gen} onDone={() => setGen((g) => g + 1)} />;
}
function AddInner({ onDone }: { onDone: () => void }) {
  const [state, action, pending] = useActionState<AdminState & { status?: string }, FormData>(async (p, fd) => { const r = await addMember(p, fd); if (r.ok) onDone(); return r; }, {});
  return (
    <form action={action} className="card space-y-2 text-sm">
      <h2 className="font-medium">Add a member</h2>
      <div className="grid grid-cols-2 gap-2">
        <input name="full_name" placeholder="Name" className="input" />
        <input name="email" type="email" required placeholder="Email *" className="input" />
        <input name="address" placeholder="Address" className="input col-span-2" />
        <input name="city" placeholder="City" className="input" />
        <input name="zipcode" placeholder="Zipcode" className="input" />
        <input name="lat" {...COORD} placeholder="Latitude" className="input" />
        <input name="lon" {...COORD} placeholder="Longitude" className="input" />
        <select name="gender" defaultValue="" className="input"><option value="">Gender</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select>
        <input name="weight_lb" type="number" step="0.1" placeholder="W (lb)" className="input" />
        <input name="car_passengers" type="number" min={0} max={14} placeholder="Passengers they can drive (0 = no car)" className="input col-span-2" />
      </div>
      {state.error && <p style={{ color: "var(--g-red)" }}>{state.error}</p>}
      <button disabled={pending} className="btn-primary">{pending ? "Adding…" : "Add member"}</button>
      <p className="text-xs" style={{ color: "var(--g-grey-600)" }}>If this email already has an account they join instantly; otherwise they’re auto-joined (with these details) the moment they sign up.</p>
    </form>
  );
}

export function MemberCapForm({ cap, count }: { cap: number | null; count: number }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(setMemberCap, {});
  const [enabled, setEnabled] = useState(cap != null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-1.5">
        <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Cap team size
      </label>
      {enabled && <input name="cap" type="number" min={1} defaultValue={cap ?? Math.max(count, 1)} className="input w-20 py-0.5" />}
      <button disabled={pending} className="btn-text py-0.5 text-xs">{pending ? "Saving…" : "Save"}</button>
      {enabled && <span className="text-xs" style={{ color: "var(--g-grey-600)" }}>Join code stops working at the cap; members you add here aren’t blocked.</span>}
      {state.error && <span className="text-xs" style={{ color: "var(--g-red)" }}>{state.error}</span>}
      {state.ok && <span className="text-xs" style={{ color: "var(--g-green)" }}>Saved</span>}
    </form>
  );
}

export function ImportMembersForm() {
  const [state, action, pending] = useActionState<AdminState & { summary?: string }, FormData>(importMembers, {});
  return (
    <form action={action} className="card space-y-2 text-sm">
      <h2 className="font-medium">Import from a sheet</h2>
      <p className="text-xs" style={{ color: "var(--g-grey-600)" }}>Copy the rows from Google Sheets (with the header row) and paste here. Columns: <span className="font-mono">Name Email Address Latitude Longitude City Zipcode Passengers Gender W(lb)</span> — any order, missing ones are fine, only Email is required.</p>
      <textarea name="csv" rows={6} placeholder={"Name\tEmail\tAddress\tLatitude\tLongitude\tCity\tZipcode\tPassengers\tGender\tW(lb)\nBrandon Lum\tbrandon@ucsd.edu\t123 Main St\t32.88\t-117.23\tSan Diego\t92093\t3\tM\t150"} className="input font-mono text-xs" />
      {state.error && <p style={{ color: "var(--g-red)" }}>{state.error}</p>}
      {state.summary && <p style={{ color: "var(--g-green)" }}>{state.summary}</p>}
      <button disabled={pending} className="btn-primary">{pending ? "Importing…" : "Import"}</button>
    </form>
  );
}

/** Edit-row cells: square, borderless (the grid lines come from the gap), blue
 * selection outline like a Google Sheets cell. */
const CELL = "block h-7 w-full rounded-none border-0 bg-white px-1.5 text-[13px] outline-none focus:shadow-[inset_0_0_0_2px_var(--g-blue)]";
const HEAD = "flex items-end px-1.5 py-0.5 text-[11px] font-medium";

/** The roster's ✏️ inline editor (members-sheet.tsx) — a row spanning the table, laid
 * out like a strip of spreadsheet: a header row of field names, one row of cells, no gaps. */
export function MemberEditRow({ index, profile: p, role, colSpan, onClose }: { index: number; profile: Profile; role: string; colSpan: number; onClose: () => void }) {
  const id = (name: string) => `edit-${p.id}-${name}`;
  const cells: { name: string; label: string; width: string; input: ReactNode }[] = [
    ...FIELDS.filter((f) => f.name !== "email").map((f) => ({
      name: f.name, label: f.label, width: f.name === "address" ? "16rem" : f.name === "zipcode" ? "5.5rem" : f.name === "lat" || f.name === "lon" ? "7rem" : "9rem",
      input: <input id={id(f.name)} name={f.name} {...(f.type === "coord" ? COORD : { type: f.type ?? "text" })} defaultValue={(p[f.name] as string | number | null) ?? ""} className={CELL} />,
    })),
    { name: "gender", label: "Gender", width: "6rem", input: <select id={id("gender")} name="gender" defaultValue={p.gender ?? ""} className={CELL}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select> },
    { name: "weight_lb", label: "W (lb)", width: "4.5rem", input: <input id={id("weight_lb")} name="weight_lb" type="text" inputMode="decimal" pattern="[0-9]*\.?[0-9]*" defaultValue={p.weight_lb ?? ""} className={CELL} /> },
    { name: "birthday", label: "Birthday", width: "8.5rem", input: <input id={id("birthday")} name="birthday" type="date" min="1900-01-01" defaultValue={p.birthday ?? ""} className={CELL} /> },
    { name: "car_passengers", label: "Passengers", width: "5.5rem", input: <input id={id("car_passengers")} name="car_passengers" type="text" inputMode="numeric" pattern="[0-9]|1[0-4]" title="0–14" defaultValue={p.car_passengers} className={CELL} /> },
  ];
  return (
    <tr>
      <td className="gutter">{index}</td>
      <td colSpan={colSpan} className="!p-1.5" style={{ background: "var(--g-blue-tint)" }}>
        <form action={updateMember} onSubmit={onClose} className="space-y-1.5 text-xs">
          <input type="hidden" name="user_id" value={p.id} />
          <input type="hidden" name="birthday_was" value={p.birthday ?? ""} />
          <div className="overflow-x-auto">
            <div className="inline-grid grid-flow-col grid-rows-[auto_auto] gap-px border" style={{ gridTemplateColumns: cells.map((c) => c.width).join(" "), background: "var(--g-grey-300)", borderColor: "var(--g-grey-300)" }}>
              {cells.flatMap((c) => [
                <label key={`${c.name}-h`} htmlFor={id(c.name)} className={HEAD} style={{ background: "#f8f9fa", color: "var(--g-grey-600)" }}>{c.label}</label>,
                <div key={c.name}>{c.input}</div>,
              ])}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button className="btn-primary py-1">Save</button>
            <button type="button" onClick={onClose} className="btn-text py-1">Cancel</button>
            <span className="text-[11px]" style={{ color: "var(--g-grey-600)" }}>{p.email} · role: {role}</span>
          </div>
        </form>
      </td>
    </tr>
  );
}
