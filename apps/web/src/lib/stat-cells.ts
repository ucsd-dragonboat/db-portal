// Statistics cells an admin can type into (statistics/stats-sheet.tsx). The admin types
// the total they want shown; what's stored is the difference from the computed count
// (migrations 0025, 0043), so later carpools / RSVPs keep adding to it. Shared by the
// browser (to show the new total straight away) and the server action (which re-checks).

export const STAT_FIELDS = {
  attendance: { column: "attendance_adjustment", whole: true, label: "Attendance" },
  drives: { column: "drives_adjustment", whole: true, label: "Times Drove" },
  /** Kilometres (what the routes record); the page shows it in miles or km. */
  distance: { column: "miles_adjustment", whole: false, label: "Distance Drove" },
  minutes: { column: "minutes_adjustment", whole: true, label: "Minutes Drove" },
} as const;
export type StatKey = keyof typeof STAT_FIELDS;

export const isStatKey = (k: string): k is StatKey => Object.hasOwn(STAT_FIELDS, k);

/** "12", "1,200", "4 times" → a total of 0 or more (whole for counts; distance in km). */
export function parseStat(key: StatKey, raw: string): { value: number } | { error: string } {
  const f = STAT_FIELDS[key];
  const t = raw.trim().replace(/,/g, "").replace(/\s*(km|min|mins|minutes?|times?|x)$/i, "");
  const n = Number(t);
  if (!t || !Number.isFinite(n) || n < 0) return { error: `${f.label} must be a number, 0 or more.` };
  if (f.whole && !Number.isInteger(n)) return { error: `${f.label} must be a whole number.` };
  return { value: f.whole ? n : Math.round(n * 1000) / 1000 };
}

export type DistanceUnit = "mi" | "km";
export const KM_PER_MI = 1.609344;
export const kmTo = (km: number, unit: DistanceUnit) => (unit === "mi" ? km / KM_PER_MI : km);
export const toKm = (v: number, unit: DistanceUnit) => (unit === "mi" ? v * KM_PER_MI : v);
