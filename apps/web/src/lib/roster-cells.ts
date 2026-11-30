// Members roster cells an admin can type into (members-sheet.tsx), and how a typed or
// pasted string becomes the stored value. Shared by the browser (to show the new value
// straight away) and the server action (which re-checks everything).

import { parseBirthday } from "@/lib/birthday";

/** Column key → profiles column. Email (the login) and Role (its own menu) aren't here. */
export const EDITABLE = {
  name: "full_name", address: "address", lat: "lat", lon: "lon", city: "city", zipcode: "zipcode",
  passengers: "car_passengers", gender: "gender", weight: "weight_lb", birthday: "birthday",
} as const;
export type EditKey = keyof typeof EDITABLE;
export type EditField = (typeof EDITABLE)[EditKey];
export type CellStored = string | number | null;

export const isEditKey = (k: string): k is EditKey => Object.hasOwn(EDITABLE, k);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "2003-05-17", "5/17/2003" or "May 17, 2003" → "2003-05-17"; null if it isn't a real past date. */
function birthday(s: string): string | null {
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return parseBirthday(`${m[1]}-${pad(+m[2])}-${pad(+m[3])}`);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return parseBirthday(`${m[3]}-${pad(+m[1])}-${pad(+m[2])}`);
  m = s.toLowerCase().match(/^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/);
  if (m && MONTHS.includes(m[1])) return parseBirthday(`${m[3]}-${pad(MONTHS.indexOf(m[1]) + 1)}-${pad(+m[2])}`);
  return null;
}

function num(s: string, label: string, min: number, max: number): { value: number } | { error: string } {
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && n >= min && n <= max ? { value: n } : { error: `${label} must be a number from ${min} to ${max}` };
}

/** What a typed or pasted string stores as. Blank clears (Name can't be blank; Passengers
 * blank = 0, no car). */
export function parseCell(key: EditKey, raw: string): { value: CellStored } | { error: string } {
  const s = raw.trim();
  switch (key) {
    case "name": return s ? { value: s.slice(0, 200) } : { error: "Name can’t be blank" };
    case "address": case "city": case "zipcode": return { value: s ? s.slice(0, 300) : null };
    case "lat": return s ? num(s, "Latitude", -90, 90) : { value: null };
    case "lon": return s ? num(s, "Longitude", -180, 180) : { value: null };
    case "passengers": {
      if (!s || /^no( car)?$/i.test(s)) return { value: 0 };
      const n = Number(s.replace(/\s*seats?$/i, ""));
      return Number.isInteger(n) && n >= 0 && n <= 14 ? { value: n } : { error: "Passengers must be a whole number from 0 to 14" };
    }
    case "gender": {
      if (!s) return { value: null };
      const g = { m: "male", male: "male", f: "female", female: "female", o: "other", other: "other" }[s.toLowerCase()];
      return g ? { value: g } : { error: "Gender must be Male, Female or Other" };
    }
    case "weight": return s ? num(s.replace(/\s*(lbs?|pounds?)$/i, ""), "Weight (lb)", 1, 1000) : { value: null };
    case "birthday": {
      if (!s) return { value: null };
      const b = birthday(s);
      return b ? { value: b } : { error: "Birthday must be a real past date, like 5/17/2003" };
    }
  }
}

/** The stored value as the text you edit / copy (round-trips through parseCell). */
export function rawCell(key: EditKey, v: CellStored | undefined): string {
  if (v === null || v === undefined) return "";
  if (key === "birthday" && typeof v === "string") { const [y, m, d] = v.split("-").map(Number); return `${m}/${d}/${y}`; }
  if (key === "gender" && typeof v === "string") return v[0].toUpperCase() + v.slice(1);
  return String(v);
}
