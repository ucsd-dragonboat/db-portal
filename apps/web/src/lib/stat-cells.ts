// Statistics cells an admin can type into (statistics/stats-sheet.tsx). The admin types
// the total they want shown; what's stored is the difference from the computed count
// (migrations 0025, 0043), so later carpools / RSVPs keep adding to it. Shared by the
// browser (to show the new total straight away) and the server action (which re-checks).

export const STAT_FIELDS = {
  attendance: { column: "attendance_adjustment", whole: true, label: "Attendance" },
  drives: { column: "drives_adjustment", whole: true, label: "Times Drove" },
  miles: { column: "miles_adjustment", whole: false, label: "Miles Drove" },
  minutes: { column: "minutes_adjustment", whole: true, label: "Minutes Drove" },
} as const;
export type StatKey = keyof typeof STAT_FIELDS;

export const isStatKey = (k: string): k is StatKey => Object.hasOwn(STAT_FIELDS, k);

/** "12", "12.5 mi", "1,200" → a total of 0 or more (whole for counts). */
export function parseStat(key: StatKey, raw: string): { value: number } | { error: string } {
  const f = STAT_FIELDS[key];
  const t = raw.trim().replace(/,/g, "").replace(/\s*(mi|miles?|min|mins|minutes?|times?|x)$/i, "");
  const n = Number(t);
  if (!t || !Number.isFinite(n) || n < 0) return { error: `${f.label} must be a number, 0 or more.` };
  if (f.whole && !Number.isInteger(n)) return { error: `${f.label} must be a whole number.` };
  return { value: f.whole ? n : Math.round(n * 10) / 10 };
}
