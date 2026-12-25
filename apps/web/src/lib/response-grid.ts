import { clockLabel, parseClock } from "@db/carpool";
import { toChoice, ATTENDANCE_OPTIONS, attendancePrompt } from "@/lib/attendance";
import { htmlToText } from "@/lib/html";
import { fmtSortable } from "@/lib/format";
import { isFileAnswer } from "@/lib/form-files";
import type { Form, FormQuestion, FormResponse, Profile, Rsvp } from "@/lib/database.types";

const choiceLabel = Object.fromEntries(ATTENDANCE_OPTIONS.map((o) => [o.value, o.label.replace(/ [^\w\s]+$/u, "")]));

/** `prompt` and `kind` are here so the day's column header can be the attendance
 * question itself, not just the day's title. */
export type GridEvent = { id: string; title: string; starts_at: string; kind: string; prompt: string | null };

/** One stored answer → display text (arrays joined, booleans Yes/No, HTML flattened). */
export function flattenAnswer(a: unknown): string {
  if (a == null || a === "") return "";
  if (isFileAnswer(a)) return a.map((f) => f.name).join(", ");
  if (Array.isArray(a)) return a.join(", ");
  if (typeof a === "boolean") return a ? "Yes" : "No";
  return htmlToText(String(a));
}

/** One row per responded member — shared by the admin Responses page (table + CSV) and the Sheets sync. */
export function buildResponseGrid(input: {
  form: Form;
  events: GridEvent[];
  profiles: Profile[];
  responses: FormResponse[];
  rsvps: Rsvp[];
  pickups: { id: string; name: string }[];
}) {
  const { form, events, responses, rsvps, pickups } = input;
  const rsvpBy = new Map<string, Rsvp>();
  for (const r of rsvps) rsvpBy.set(`${r.event_id}:${r.user_id}`, r);
  const pickupName = new Map(pickups.map((p) => [p.id, p.name]));
  // Info blocks and day position markers carry no answers — no column in the table/CSV/sheet.
  const questions = ((form.questions as unknown as FormQuestion[]) ?? []).filter((q) => q.type !== "info" && q.type !== "day" && q.type !== "section");
  const profiles = [...input.profiles].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const respBy = new Map(responses.map((r) => [r.user_id, r]));
  const responded = profiles.filter((p) => respBy.has(p.id));
  const missing = profiles.filter((p) => !respBy.has(p.id));

  const rideCell = (r: Rsvp | undefined) => {
    if (!r) return "";
    const c = toChoice(r); let s = choiceLabel[c ?? ""] ?? "";
    if (r.ride === "driver") s += ` (${r.seats ?? "?"} seats)`;
    if (r.earliest_leave) s += ` · can leave ${clockLabel(parseClock(r.earliest_leave) ?? 0)}`;
    if (r.ride === "needs_ride") s += ` @ ${r.pickup_location_id ? pickupName.get(r.pickup_location_id) ?? "?" : r.pickup_address ?? "home"}`;
    if (r.note) s += ` — ${r.note}`;
    return s;
  };
  const ansCell = (uid: string, q: FormQuestion) =>
    flattenAnswer((respBy.get(uid)?.answers as Record<string, unknown> | null)?.[q.id]);

  const dueAt = form.due_at ? new Date(form.due_at) : null;
  const isLate = (uid: string) => {
    const r = respBy.get(uid);
    return !!dueAt && !!r && new Date(r.first_submitted_at ?? r.submitted_at) > dueAt;
  };
  // Day columns are headed by the attendance question as the member saw it, and custom
  // columns by the question's own text — so a sheet's header row reads like the form.
  const header = ["Name", "Email", "Weight (lb)", "Phone", ...events.map((e) => attendancePrompt(e.prompt, e)), ...questions.map((q) => htmlToText(q.label)), "Submitted", "On time"];
  const rows: (string | number)[][] = responded.map((p) => [p.full_name, p.email, p.weight_lb ?? "", p.phone ?? "", ...events.map((e) => rideCell(rsvpBy.get(`${e.id}:${p.id}`))), ...questions.map((q) => ansCell(p.id, q)), fmtSortable(respBy.get(p.id)!.submitted_at), dueAt ? (isLate(p.id) ? "Late" : "On time") : ""]);
  const lateFlags = responded.map((p) => isLate(p.id));

  return { questions, profiles, responded, missing, header, rows, lateFlags };
}
